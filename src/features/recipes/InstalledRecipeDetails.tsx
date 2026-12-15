import React, { useEffect, useState } from "react";
import { View } from "react-native";
import type { RecipeParameterSlot, RecipeRuleTemplate, RecipeWorkoutTemplate } from "../../contracts/recipe";
import type { InstalledRecipe, RecipeActivation, RecipePort } from "../../contracts/recipeInstallation";
import type { TrainingParameterVersion, TrainingPort, WorkoutPreview } from "../../contracts/training";
import { Button, Divider, FormError, Text, sharedStyles } from "../../design-system";
import { dateFieldToday, readableError, shiftDateField } from "../../presentation/dateFields";
import { ParameterChoice, RecipeDateField, thresholdOperator } from "./RecipeFields";
import { recipeMapping } from "./RecipeImport";
import { useRecipeAction } from "./useRecipeAction";

type SetupProps = {
  slot: RecipeParameterSlot;
  install: InstalledRecipe;
  service: RecipePort;
  parameters: readonly TrainingParameterVersion[];
  timeZone: string;
};

function useSetupTarget({ slot, install, parameters }: SetupProps) {
  const prior = install.mappings.find(({ slotId }) => slotId === slot.id);
  const [selected, setSelected] = useState(() => {
    const available = parameters.find(({ id, version }) => id === prior?.parameterId && version === prior.parameterVersion);
    return available?.id ?? "";
  });
  const target = parameters.find(({ id, valueWatts }) => id === selected && valueWatts >= slot.minWatts && valueWatts <= slot.maxWatts);
  return { selected, setSelected, target };
}

function ActivationForm({ template, onActivate, onCancel, ...props }: SetupProps & {
  template: RecipeRuleTemplate;
  onActivate: () => void;
  onCancel: () => void;
}) {
  const { slot, service, parameters, install, timeZone } = props;
  const { selected, setSelected, target } = useSetupTarget(props);
  const [today] = useState(() => dateFieldToday(timeZone));
  const [from, setFrom] = useState(() => shiftDateField(today, -29));
  const [until, setUntil] = useState(() => shiftDateField(today, 1));
  const [through, setThrough] = useState(() => shiftDateField(today, 14));
  const [review, setReview] = useState<{
    activation: RecipeActivation;
    target: TrainingParameterVersion;
  } | null>(null);
  const { busy, error, run } = useRecipeAction();
  const rule = review?.activation.rule;
  const staleTarget = review && !parameters.some(({ id, version }) => id === review.target.id && version === review.target.version);
  const metric = install.recipe.definitions.find(({ ref }) => ref.id === template.metricRef.id && ref.version === template.metricRef.version);

  return (
    <View style={sharedStyles.gap}>
      {review && rule ? (
        <>
          <Text accessibilityRole="header" variant="heading">Review rule activation</Text>
          <Text>{template.label} · {review.target.name} · {review.target.valueWatts} W · target v{review.target.version}</Text>
          <Text variant="small">{metric?.label} v{template.metricRef.version} {thresholdOperator[rule.threshold.operator]} {rule.threshold.threshold} {rule.threshold.unit} · at least {rule.threshold.minimumEligibleRows} contributing sessions</Text>
          <Text variant="small">Local history from {rule.threshold.context.fromLocalDate} up to {rule.threshold.context.toLocalDateExclusive} (exclusive) · propose changes through {rule.throughLocalDate}</Text>
          <Text variant="small">Change {rule.deltaWatts} W · maximum change {rule.maxDeltaWatts} W · permitted range {rule.minWatts}–{rule.maxWatts} W</Text>
          <Text variant="small">Minimum {rule.cooldownMinutes} minutes between proposals · events expire after {rule.maxEventAgeMinutes} minutes</Text>
          <Text muted>Allow this rule to evaluate matching local sessions. A suggested training change still needs your approval.</Text>
          {staleTarget ? <Text accessibilityLiveRegion="polite">This target changed locally. Review the activation settings again.</Text> : null}
          <Button label="Confirm and activate rule" disabled={busy || Boolean(staleTarget)} onPress={() => void run(async () => {
            await service.activate(review.activation);
            onActivate();
          })} />
          <Button label="Edit activation settings" secondary disabled={busy} onPress={() => setReview(null)} />
        </>
      ) : (
        <>
          <Text>{template.label}</Text>
          <ParameterChoice slot={slot} parameters={parameters} selected={selected} disabled={busy} onChange={setSelected} />
          <RecipeDateField label="Metric window start" value={from} disabled={busy} onChange={setFrom} />
          <RecipeDateField label="Metric window end (exclusive)" value={until} disabled={busy} onChange={setUntil} />
          <RecipeDateField label="Adjust workouts through" value={through} disabled={busy} onChange={setThrough} />
          <Button label="Review rule activation" disabled={busy || !target} onPress={() => {
            if (target) void run(async () => {
              const activation = await service.previewActivation(install.digest, template.id, recipeMapping(slot, target), {
                context: { fromLocalDate: from.trim(), toLocalDateExclusive: until.trim() }, throughLocalDate: through.trim(),
              });
              setReview({ activation, target });
            });
          }} />
        </>
      )}
      <FormError message={error} />
      <Button label="Cancel rule setup" secondary disabled={busy} onPress={onCancel} />
    </View>
  );
}

function WorkoutTemplateForm({ template, training, onSave, onCancel, ...props }: SetupProps & {
  template: RecipeWorkoutTemplate;
  training: TrainingPort;
  onSave: (title: string) => void;
  onCancel: () => void;
}) {
  const { slot, install, service, parameters, timeZone } = props;
  const { selected, setSelected, target } = useSetupTarget(props);
  const [date, setDate] = useState(() => dateFieldToday(timeZone));
  const [review, setReview] = useState<WorkoutPreview | null>(null);
  const { busy, error, run } = useRecipeAction();

  return (
    <View style={sharedStyles.gap}>
      {review ? (
        <>
          <Text accessibilityRole="header" variant="heading">Review scheduled workout</Text>
          <Text>{review.input.title} · {review.input.localDate}</Text>
          {review.prescription.blocks.map((block, index) => (
            <Text variant="small" key={index}>{block.durationSeconds / 60} min · {block.watts} W · target v{block.parameter?.version}</Text>
          ))}
          <Button label="Save to training plan" disabled={busy} onPress={() => void run(async () => {
            const workout = await training.saveWorkout(review);
            onSave(workout.title);
          })} />
          <Button label="Edit workout settings" secondary disabled={busy} onPress={() => setReview(null)} />
        </>
      ) : (
        <>
          <Text>{template.label} · {template.durationMinutes} min</Text>
          <ParameterChoice slot={slot} parameters={parameters} selected={selected} disabled={busy} onChange={setSelected} />
          <RecipeDateField label="Workout date" value={date} disabled={busy} onChange={setDate} />
          <Button label="Review workout" disabled={busy || !target} onPress={() => {
            if (target) void run(async () => setReview(await service.previewWorkout(install.digest, template.id, recipeMapping(slot, target), date.trim(), timeZone)));
          }} />
        </>
      )}
      <FormError message={error} />
      <Button label="Cancel workout setup" secondary disabled={busy} onPress={onCancel} />
    </View>
  );
}

type TemplateSetup = { kind: "rule"; template: RecipeRuleTemplate } | { kind: "workout"; template: RecipeWorkoutTemplate };

export function InstalledRecipeDetails({ install, service, parameters, timeZone, training, readOnly }: {
  install: InstalledRecipe;
  service: RecipePort;
  parameters: readonly TrainingParameterVersion[];
  timeZone: string;
  training: TrainingPort;
  readOnly: boolean;
}) {
  const [active, setActive] = useState<readonly string[] | null>(null);
  const [setup, setSetup] = useState<TemplateSetup | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const { digest, recipe, mappings } = install;

  useEffect(() => {
    let mounted = true;
    if (!recipe.rules.length) return;
    void service.activatedRules(digest).then((ids) => {
      if (mounted) setActive(ids);
    }).catch((failure: unknown) => {
      if (mounted) setError(readableError(failure));
    });
    return () => { mounted = false; };
  }, [service, digest, recipe.rules.length, refresh]);

  const slot = recipe.slots.find(({ id }) => id === setup?.template.slotId);
  return (
    <View style={sharedStyles.gap}>
      {recipe.slots.map((item) => {
        const mapping = mappings.find(({ slotId }) => slotId === item.id);
        const target = parameters.find(({ id, version }) => id === mapping?.parameterId && version === mapping.parameterVersion);
        const status = target ? `${target.name} · ${target.valueWatts} W · v${target.version}` : mapping
          ? `Saved target v${mapping.parameterVersion} has changed or is unavailable. Review a new mapping during setup.`
          : "Mapping required for rules and workouts";
        return <Text key={item.id} variant="small" muted>{item.label} · {status}</Text>;
      })}
      {recipe.rules.map((template) => (
        <View key={template.id} style={sharedStyles.gap}>
          <Text>{template.label} · {template.required ? "Methodology-required" : "Optional"} · {active ? active.includes(template.id) ? "Active" : "Inactive" : "Checking status"}</Text>
          {!readOnly && active && !active.includes(template.id) && !setup ? <Button label={`Set up ${template.label}`} secondary onPress={() => {
            setNotice(null);
            setSetup({ kind: "rule", template });
          }} /> : null}
        </View>
      ))}
      {recipe.workouts?.map((template) => (
        <View key={template.id} style={sharedStyles.gap}>
          <Text>{template.label} · {template.durationMinutes} min · workout template</Text>
          {!readOnly && !setup ? <Button label={`Schedule ${template.label}`} secondary onPress={() => {
            setNotice(null);
            setSetup({ kind: "workout", template });
          }} /> : null}
        </View>
      ))}
      {setup && slot ? <Divider /> : null}
      {setup?.kind === "rule" && slot ? (
        <ActivationForm slot={slot} install={install} service={service} parameters={parameters} timeZone={timeZone} template={setup.template} onCancel={() => setSetup(null)} onActivate={() => {
          setSetup(null);
          setError(null);
          setRefresh((current) => current + 1);
          setNotice("Rule activated. You can review suggestions in Adjustment rules.");
        }} />
      ) : null}
      {setup?.kind === "workout" && slot ? (
        <WorkoutTemplateForm slot={slot} install={install} service={service} parameters={parameters} timeZone={timeZone} training={training} template={setup.template} onCancel={() => setSetup(null)} onSave={(title) => {
          setSetup(null);
          setNotice(`${title} was added to your training plan.`);
        }} />
      ) : null}
      {notice ? <Text accessibilityLiveRegion="polite">{notice}</Text> : null}
      <FormError message={error} />
    </View>
  );
}
