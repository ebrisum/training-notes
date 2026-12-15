import { RevisionConflictError } from "../contracts";
import type { Clock, DataReader } from "../contracts";
import type {
  DefinitionRef,
  MetricCatalogPort,
  MetricCatalogSnapshot,
  MetricContext,
  MetricDefinition,
  MetricOutputPort,
  MetricOutputResult,
  MetricPort,
  MetricResult,
} from "../contracts/metrics";
import {
  calculateMetrics,
  compileMetricCatalog,
  MAX_METRIC_CATALOG_DEFINITIONS,
  METRIC_ROW_LIMIT,
  metricRefKey,
  normalizeMetricContext,
  parseDefinitionRef,
  parseMetricCatalogSnapshot,
} from "../domain/metrics";

export class MetricService implements MetricPort, MetricOutputPort {
  constructor(
    private readonly reader: DataReader,
    private readonly catalog: MetricCatalogPort,
    private readonly clock: Clock,
    private readonly catalogSeeds: readonly MetricDefinition[] = [],
  ) {}

  async list(): Promise<MetricCatalogSnapshot> {
    return (await this.compileCurrentCatalog()).snapshot;
  }

  private async compileCurrentCatalog() {
    const snapshot = await this.catalog.load();
    if (!Array.isArray(snapshot?.definitions))
      return compileMetricCatalog(snapshot);
    const keys = new Set(
      snapshot.definitions.map(({ ref }) => metricRefKey(ref)),
    );
    const compiled = compileMetricCatalog({
      ...snapshot,
      definitions: [
        ...snapshot.definitions,
        ...this.catalogSeeds.filter(({ ref }) => !keys.has(metricRefKey(ref))),
      ],
    });
    if (this.catalogSeeds.length) {
      const bundled = compileMetricCatalog({
        revision: 0,
        definitions: this.catalogSeeds,
      });
      for (const [key, seed] of bundled.byRef) {
        const active = compiled.byRef.get(key);
        if (
          JSON.stringify(active?.definition) !== JSON.stringify(seed.definition)
        ) {
          throw new Error(
            "A saved definition conflicts with a bundled metric version",
          );
        }
      }
    }
    return compiled;
  }

  async install(
    expectedRevision: number,
    definitions: readonly MetricDefinition[],
  ): Promise<MetricCatalogSnapshot> {
    const current = await this.list();
    if (current.revision !== expectedRevision)
      throw new RevisionConflictError();
    if (!Array.isArray(definitions) || !definitions.length) {
      throw new Error("Provide at least one metric definition");
    }
    if (
      definitions.length + current.definitions.length >
      MAX_METRIC_CATALOG_DEFINITIONS
    ) {
      throw new Error("Metric catalog exceeds the definition limit");
    }
    const next = parseMetricCatalogSnapshot({
      revision: current.revision + 1,
      definitions: [...current.definitions, ...definitions],
    });
    await this.catalog.save(next, expectedRevision);
    return parseMetricCatalogSnapshot(next);
  }

  async evaluate(
    requestRef: DefinitionRef,
    requestContext: MetricContext,
    expectedInputRevision?: string,
  ): Promise<MetricResult> {
    const result = (
      await this.evaluateRequest(
        [requestRef],
        requestContext,
        expectedInputRevision,
        true,
      )
    )[0]!;
    if ("points" in result)
      throw new Error("Scalar evaluation returned a series");
    return result;
  }

  evaluateOutputs(
    requestRefs: readonly DefinitionRef[],
    requestContext: MetricContext,
    expectedInputRevision?: string,
  ): Promise<readonly MetricOutputResult[]> {
    return this.evaluateRequest(
      requestRefs,
      requestContext,
      expectedInputRevision,
      false,
    );
  }

  private async evaluateRequest(
    requestRefs: readonly DefinitionRef[],
    requestContext: MetricContext,
    expectedInputRevision: string | undefined,
    scalarOnly: boolean,
  ): Promise<readonly MetricOutputResult[]> {
    if (!Array.isArray(requestRefs) || requestRefs.length > 32)
      throw new Error("Metric output request exceeds the batch limit");
    const refs = Array.from(requestRefs, parseDefinitionRef);
    const context = normalizeMetricContext(requestContext);
    if (!refs.length) return [];
    const catalog = await this.compileCurrentCatalog();
    const evaluatedAt = this.clock.now();
    const known = refs.filter((ref) => {
      const target = catalog.byRef.get(metricRefKey(ref));
      return target && (!scalarOnly || target.grain === "scalar");
    });
    const data = known.length
      ? await this.reader.query({ ...context, limit: METRIC_ROW_LIMIT })
      : null;
    const stale =
      expectedInputRevision !== undefined &&
      data?.inputRevision !== expectedInputRevision;
    const truncated =
      !!data && (data.truncated || data.entries.length > METRIC_ROW_LIMIT);
    const values =
      data && !stale && !truncated
        ? calculateMetrics(catalog, known, data.entries)
        : [];
    let index = 0;
    return refs.map((ref): MetricOutputResult => {
      const target = catalog.byRef.get(metricRefKey(ref));
      const evidence = {
        ref,
        context,
        unit: target?.definition.unit ?? null,
        origin: target?.definition.origin ?? null,
        definitionClosure: target?.closure ?? [],
        catalogRevision: catalog.snapshot.revision,
        evaluatedAt,
        coverage: "unknown",
        inputRevision: null,
        evaluatedSampleCount: 0,
        eligibleSampleCount: 0,
      } as const;
      if (!target)
        return { ...evidence, status: "invalid", reason: "unknown-definition" };
      if (scalarOnly && target.grain === "series")
        return { ...evidence, status: "invalid", reason: "incompatible-grain" };
      if (!data) throw new Error("Metric input snapshot is unavailable");
      const withInput = {
        ...evidence,
        inputRevision: data.inputRevision,
        evaluatedSampleCount: data.entries.length,
      };
      if (stale)
        return {
          ...withInput,
          status: "stale",
          reason: "input-revision-changed",
        };
      if (truncated)
        return {
          ...withInput,
          status: "insufficient",
          reason: "truncated-input",
        };
      const calculation = values[index++]!;
      const withSamples = {
        ...withInput,
        eligibleSampleCount: calculation.used.size,
      };
      switch (calculation.kind) {
        case "series":
          return {
            ...withSamples,
            status: "ready",
            grain: "series",
            points: calculation.points,
          };
        case "value":
          return { ...withSamples, status: "ready", value: calculation.value };
        case "missing":
          return {
            ...withSamples,
            status: "missing",
            reason: "no-eligible-samples",
          };
        case "invalid":
          return {
            ...withSamples,
            status: "invalid",
            reason: calculation.reason,
          };
      }
    });
  }
}
