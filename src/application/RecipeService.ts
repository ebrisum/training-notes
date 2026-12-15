import {
  RevisionConflictError,
  type ContentHasher,
  type IdGenerator,
} from "../contracts";
import type { AutomationPort } from "../contracts/automation";
import type { DashboardPort } from "../contracts/dashboard";
import type {
  DefinitionRef,
  MetricCatalogSnapshot,
  MetricContext,
  MetricOutputPort,
  MetricPort,
} from "../contracts/metrics";
import type { RecipePackage, RecipeParameterSlot } from "../contracts/recipe";
import type {
  InstalledRecipe,
  RecipeActivation,
  RecipePort,
  RecipePreview,
  RecipeSlotMapping,
  RecipeStore,
  RecipeWorkoutExport,
  RecipeWorkspace,
} from "../contracts/recipeInstallation";
import type { TrainingPort } from "../contracts/training";
import { parseAutomationRule } from "../domain/automationRule";
import { dashboardModules, parseDashboardSnapshot } from "../domain/dashboard";
import { compileMetricCatalog, metricRefKey } from "../domain/metrics";
import { parseRecipe, projectRecipe, validateRecipe } from "../domain/recipe";
import {
  checkDigest,
  installedMetricDigest,
  installedRuleId,
  MAX_INSTALLED_RECIPES,
  parseRecipeMappings,
  recipeCatalog,
} from "../domain/recipeInstallation";
import { validateTrainingId } from "../domain/training";

type MetricReader = Pick<MetricPort, "evaluate"> & MetricOutputPort;

/** Coordinates only local, user-confirmed recipe operations. */
export class RecipeService implements RecipePort {
  constructor(
    private readonly store: RecipeStore,
    private readonly hasher: ContentHasher,
    private readonly ids: IdGenerator,
    private readonly dashboard: Pick<DashboardPort, "load">,
    private readonly personalMetrics: MetricPort,
    private readonly metricReader: (
      snapshot: MetricCatalogSnapshot,
    ) => MetricReader,
    private readonly training: TrainingPort,
    private readonly automation: AutomationPort,
  ) {}

  list() {
    return this.store.load();
  }

  async preview(input: string | Uint8Array): Promise<RecipePreview> {
    const recipe = parseRecipe(input);
    const [state, digest] = await Promise.all([
      this.list(),
      this.digest(recipe),
    ]);
    return {
      expectedRevision: state.revision,
      operationId: this.ids.next(),
      digest,
      recipe,
    };
  }

  async install(
    preview: RecipePreview,
    mappings: readonly RecipeSlotMapping[] = [],
  ): Promise<InstalledRecipe> {
    const recipe = validateRecipe(preview.recipe);
    const digest = await this.digest(recipe);
    validateTrainingId(preview.operationId);
    if (digest !== preview.digest)
      throw new RevisionConflictError("Recipe changed. Preview it again.");
    const checkedMappings = parseRecipeMappings(mappings, recipe);
    const state = await this.list();
    const operationId = preview.operationId;
    const prior = this.replay(
      state.installs,
      operationId,
      digest,
      recipe,
      checkedMappings,
    );
    if (prior) return prior;
    if (state.revision !== preview.expectedRevision)
      throw new RevisionConflictError(
        "Installed recipes changed. Preview the recipe again.",
      );
    if (state.installs.length >= MAX_INSTALLED_RECIPES)
      throw new Error("The local recipe collection is full.");
    const install: InstalledRecipe = {
      digest,
      recipe,
      operationId,
      mappings: checkedMappings,
    };
    recipeCatalog(install);
    await Promise.all(
      checkedMappings.map((mapping) => this.checkMapping(install, mapping)),
    );
    try {
      await this.store.save(
        {
          ...state,
          revision: state.revision + 1,
          installs: [...state.installs, install],
          activeDigest: state.activeDigest ?? digest,
        },
        state.revision,
      );
    } catch (failure) {
      const current = await this.list();
      const replay = this.replay(
        current.installs,
        operationId,
        digest,
        recipe,
        checkedMappings,
      );
      if (replay) return replay;
      throw failure;
    }
    return install;
  }

  async select(digest: string | null, revision: number): Promise<void> {
    const state = await this.list();
    if (state.revision !== revision) throw new RevisionConflictError();
    if (
      digest !== null &&
      !state.installs.some((item) => item.digest === digest)
    )
      throw new Error("Installed recipe is unavailable");
    if (state.activeDigest === digest) return;
    await this.store.save(
      { ...state, revision: revision + 1, activeDigest: digest },
      revision,
    );
  }

  async getWorkspace(digest: string): Promise<RecipeWorkspace> {
    const install = await this.getInstall(digest);
    const catalog = recipeCatalog(install);
    return {
      title: install.recipe.title,
      modules: catalog.modules,
      outputs: this.metricReader(catalog.snapshot),
      dashboard: {
        load: async () =>
          parseDashboardSnapshot({
            schemaVersion: 1,
            revision: install.recipe.version,
            context: null,
            placements: install.recipe.placements,
          }),
        save: async () => {
          throw new Error("Installed recipe layouts are immutable");
        },
      },
    };
  }

  async evaluate(
    ref: DefinitionRef,
    context: MetricContext,
    expectedInputRevision?: string,
  ) {
    const digest = installedMetricDigest(ref);
    if (!digest)
      return this.personalMetrics.evaluate(ref, context, expectedInputRevision);
    const install = await this.getInstall(digest);
    return this.metricReader(recipeCatalog(install).snapshot).evaluate(
      ref,
      context,
      expectedInputRevision,
    );
  }

  async exportDashboard(
    title: string,
    preserveLabels = false,
    selections: readonly { id: string; required: boolean }[] = [],
    workout?: RecipeWorkoutExport,
  ): Promise<string> {
    const [view, metrics, automation] = await Promise.all([
      this.dashboard.load(),
      this.personalMetrics.list(),
      this.automation.getState(),
    ]);
    if (!view.placements.length)
      throw new Error("Save a dashboard with at least one widget first.");
    const roots = dashboardModules
      .filter((module) =>
        view.placements.some(
          (item) =>
            item.moduleId === module.id &&
            item.moduleVersion === module.version,
        ),
      )
      .map(({ metricRef }) => metricRef);
    const slots = new Map<string, RecipeParameterSlot>();
    const rules = selections.map(({ id, required }, index) => {
      const rule = automation.rules.findLast(
        (candidate) => candidate.id === id,
      );
      if (!rule) throw new Error("A selected rule is unavailable.");
      const slotId = `target-${index + 1}`;
      slots.set(slotId, {
        id: slotId,
        label: `Power target ${index + 1}`,
        unit: "W",
        minWatts: rule.minWatts,
        maxWatts: rule.maxWatts,
      });
      roots.push(rule.threshold.ref);
      return {
        id: `rule-${index + 1}`,
        label: `Adjustment ${index + 1}`,
        required,
        metricRef: rule.threshold.ref,
        operator: rule.threshold.operator,
        unit: rule.threshold.unit,
        threshold: rule.threshold.threshold,
        minRows: rule.threshold.minimumEligibleRows,
        slotId,
        deltaWatts: rule.deltaWatts,
      };
    });
    const compiled = compileMetricCatalog(metrics);
    if (workout) {
      slots.set("workout-target", {
        id: "workout-target",
        label: "Workout target",
        unit: "W",
        minWatts: workout.minWatts,
        maxWatts: workout.maxWatts,
      });
    }
    const reachable = new Set(
      roots.flatMap((ref) => {
        const entry = compiled.byRef.get(metricRefKey(ref));
        if (!entry)
          throw new Error("A selected metric dependency is unavailable.");
        return [ref, ...entry.closure].map(metricRefKey);
      }),
    );
    const recipe = projectRecipe(
      {
        schemaVersion: 1,
        id: `recipe-${this.ids.next().toLowerCase()}`,
        version: 1,
        title,
        definitions: metrics.definitions.filter(({ ref }) =>
          reachable.has(metricRefKey(ref)),
        ),
        placements: view.placements,
        rules,
        slots: [...slots.values()],
        ...(workout
          ? {
              workouts: [
                {
                  id: "workout-template",
                  label: workout.label,
                  durationMinutes: workout.durationMinutes,
                  slotId: "workout-target",
                },
              ],
            }
          : {}),
      },
      preserveLabels,
    );
    return JSON.stringify(recipe);
  }

  async listParameters() {
    const plan = await this.training.getPlan();
    return [
      ...new Map(plan.parameters.map((item) => [item.id, item])).values(),
    ];
  }

  async previewActivation(
    digest: string,
    templateId: string,
    mapping: RecipeSlotMapping,
    scope: { context: MetricContext; throughLocalDate: string },
  ): Promise<RecipeActivation> {
    const state = await this.list();
    const install = await this.verifyInstall(
      this.findInstall(state.installs, digest),
    );
    const automation = await this.automation.getState();
    const template = install.recipe.rules.find(({ id }) => id === templateId);
    const slot = install.recipe.slots.find(({ id }) => id === template?.slotId);
    if (!template || !slot || mapping.slotId !== slot.id)
      throw new Error("Select a matching local power target.");
    const checked = parseRecipeMappings([mapping], install.recipe)[0]!;
    await this.checkMapping(install, checked);
    const id = installedRuleId(install, templateId);
    const rule = parseAutomationRule({
      schemaVersion: 1,
      id,
      version: 1,
      threshold: {
        ref: recipeCatalog(install).mapRef(template.metricRef),
        context: scope.context,
        operator: template.operator,
        threshold: template.threshold,
        unit: template.unit,
        minimumEligibleRows: template.minRows,
      },
      parameterId: checked.parameterId,
      deltaWatts: template.deltaWatts,
      maxDeltaWatts: Math.abs(template.deltaWatts),
      minWatts: slot.minWatts,
      maxWatts: slot.maxWatts,
      throughLocalDate: scope.throughLocalDate,
      cooldownMinutes: 1_440,
      maxEventAgeMinutes: 60,
    });
    return {
      digest,
      templateId,
      mapping: checked,
      recipeRevision: state.revision,
      automationRevision: automation.revision,
      rule,
    };
  }

  async activate(preview: RecipeActivation): Promise<void> {
    const current = await this.previewActivation(
      preview.digest,
      preview.templateId,
      preview.mapping,
      {
        context: preview.rule.threshold.context,
        throughLocalDate: preview.rule.throughLocalDate,
      },
    );
    const existing = (await this.automation.getState()).rules.find(
      ({ id }) => id === current.rule.id,
    );
    if (existing && JSON.stringify(existing) === JSON.stringify(current.rule))
      return;
    if (JSON.stringify(current) !== JSON.stringify(preview))
      throw new RevisionConflictError(
        "Local rule or mapping changed. Review it again.",
      );
    await this.automation.registerRule(
      current.rule,
      current.automationRevision,
      current.mapping.parameterVersion,
    );
  }

  async activatedRules(digest: string): Promise<readonly string[]> {
    const [install, state] = await Promise.all([
      this.getInstall(digest),
      this.automation.getState(),
    ]);
    return install.recipe.rules
      .filter(({ id }) =>
        state.rules.some((rule) => rule.id === installedRuleId(install, id)),
      )
      .map(({ id }) => id);
  }

  async previewWorkout(
    digest: string,
    templateId: string,
    mapping: RecipeSlotMapping,
    localDate: string,
    timeZone: string,
  ) {
    const install = await this.getInstall(digest);
    const template = install.recipe.workouts?.find(
      ({ id }) => id === templateId,
    );
    if (!template || mapping.slotId !== template.slotId)
      throw new Error("Select a matching local power target.");
    const parameter = await this.checkMapping(install, mapping);
    return this.training.previewWorkout({
      title: template.label,
      localDate,
      timeZone,
      blocks: [
        {
          durationSeconds: template.durationMinutes * 60,
          target: {
            kind: "pinned",
            parameterId: parameter.id,
            version: parameter.version,
          },
        },
      ],
    });
  }

  private async getInstall(digest: string): Promise<InstalledRecipe> {
    const state = await this.list();
    return this.verifyInstall(this.findInstall(state.installs, digest));
  }

  private async verifyInstall(
    install: InstalledRecipe,
  ): Promise<InstalledRecipe> {
    if ((await this.digest(install.recipe)) !== install.digest)
      throw new Error("Local recipe content has changed.");
    return install;
  }

  private findInstall(
    installs: readonly InstalledRecipe[],
    digest: string,
  ): InstalledRecipe {
    checkDigest(digest);
    const install = installs.find((item) => item.digest === digest);
    if (!install) throw new Error("Installed recipe is unavailable");
    return install;
  }

  private async checkMapping(
    install: InstalledRecipe,
    mapping: RecipeSlotMapping,
  ) {
    const slot = install.recipe.slots.find(({ id }) => id === mapping.slotId);
    const parameter = (await this.listParameters()).find(
      ({ id }) => id === mapping.parameterId,
    );
    if (
      !slot ||
      !parameter ||
      parameter.version !== mapping.parameterVersion ||
      parameter.valueWatts < slot.minWatts ||
      parameter.valueWatts > slot.maxWatts
    )
      throw new RevisionConflictError(
        "The chosen local target changed or is outside the recipe range.",
      );
    return parameter;
  }

  private async digest(recipe: RecipePackage): Promise<string> {
    const digest = await this.hasher.sha256(JSON.stringify(recipe));
    checkDigest(digest);
    return digest;
  }

  private replay(
    installs: readonly InstalledRecipe[],
    operationId: string,
    digest: string,
    recipe: RecipePackage,
    mappings: readonly RecipeSlotMapping[],
  ) {
    const prior = installs.find(
      (item) =>
        item.operationId === operationId ||
        item.digest === digest ||
        (item.recipe.id === recipe.id &&
          item.recipe.version === recipe.version),
    );
    if (!prior) return undefined;
    if (
      prior.digest !== digest ||
      JSON.stringify(prior.mappings) !== JSON.stringify(mappings)
    )
      throw new RevisionConflictError(
        "This recipe version or confirmation was already used with different content.",
      );
    return prior;
  }
}
