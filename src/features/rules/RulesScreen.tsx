import React, { useCallback, useRef, useState } from "react";
import { Modal } from "react-native";
import { router, useFocusEffect } from "expo-router";
import type {
  AutomationPort,
  AutomationSnapshot,
  AutomationRule,
} from "../../contracts/automation";
import { workoutEvidenceMetrics } from "../../contracts/automation";
import type { ThresholdOperator } from "../../contracts/thresholdRule";
import type { Sport } from "../../contracts";
import { ProposalCard } from "./ProposalCard";
import { evaluationOutcomeLabel } from "./proposalView";
import type { MetricDefinition, MetricPort } from "../../contracts/metrics";
import {
  Button,
  ChoiceGroup,
  Divider,
  Field,
  FormError,
  Header,
  Input,
  Loading,
  Screen,
  Section,
  Status,
  Text,
} from "../../design-system";
import { useApp } from "../../presentation";
import {
  dateFieldToday,
  readableError,
  shiftDateField,
} from "../../presentation/dateFields";

type Props = {
  service: AutomationPort;
  metrics: MetricPort;
  zone: string;
  readOnly: boolean;
  foregroundRefresh: number;
};
type Values = {
  metric: string;
  parameter: string;
  threshold: string;
  delta: string;
  maxDelta: string;
  minimum: string;
  maximum: string;
  through: string;
  from: string;
  until: string;
  cooldown: string;
  age: string;
  sessions: string;
};
const keyOf = (item: MetricDefinition) => `${item.ref.id}@${item.ref.version}`;
function emptyValues(zone: string): Values {
  const today = dateFieldToday(zone);
  return { metric: "", parameter: "", threshold: "", delta: "", maxDelta: "", minimum: "", maximum: "", through: shiftDateField(today, 14), from: shiftDateField(today, -29), until: shiftDateField(today, 1), cooldown: "1440", age: "60", sessions: "3" };
}

export function RulesScreen() {
  const { state, reload, automationRefresh } = useApp();
  return (
    <Screen keyboard safeBottom>
      <Header
        title="Adjustment rules"
        action={
          <Button
            label="Back"
            secondary
            onPress={() =>
              router.canGoBack() ? router.back() : router.replace("/library")
            }
          />
        }
      />
      {state.status === "loading" ? (
        <Loading />
      ) : state.status === "error" ? (
        <Status title="Couldn’t open your journal" retry={reload} />
      ) : (
        <RulesWorkspace
          service={state.runtime.automation}
          metrics={state.runtime.metrics}
          zone={state.runtime.timeZone}
          readOnly={state.runtime.synthetic}
          foregroundRefresh={automationRefresh}
        />
      )}
    </Screen>
  );
}

function RulesWorkspace({ service, metrics, zone, readOnly, foregroundRefresh }: Props) {
  const [snapshot, setSnapshot] = useState<AutomationSnapshot | null>(null);
  const [definitions, setDefinitions] = useState<readonly MetricDefinition[]>(
    [],
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [editingRule, setEditingRule] = useState<AutomationRule | null>(null);
  const [evidenceMode, setEvidenceMode] = useState<"range" | "session">("range");
  const [attempt, retry] = useState(0);
  const focused = useRef(false);
  const [scopeSport, setScopeSport] = useState<Sport | "any">("any");
  const [scopeSource, setScopeSource] = useState<"any" | "manual" | "recorded" | "planned">("any");
  const inFlight = useRef(false);
  const operations = useRef(new Map<string, string>());
  const [values, setValues] = useState<Values>(() => emptyValues(zone));
  const [operator, setOperator] = useState<ThresholdOperator>("gte");
  function change(field: keyof Values, value: string) {
    setValues((current) => ({ ...current, [field]: value }));
  }
  useFocusEffect(useCallback(() => {
    // A focused screen also reloads when its explicit retry or foreground counter changes.
    void attempt;
    void foregroundRefresh;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    focused.current = true;
    async function load() {
      if (inFlight.current) { timer = setTimeout(() => void load(), 100); return; }
      inFlight.current = true;
      setBusy(true);
      let processingError: string | null = null;
      try {
        if (!readOnly) {
          try { await service.evaluatePending(); }
          catch (failure) { processingError = readableError(failure); }
        }
        const [stored, catalog] = await Promise.all([service.getState(), metrics.list()]);
        if (!active) return;
        setSnapshot(stored);
        setDefinitions(catalog.definitions.filter(item => item.schemaVersion === 1 || item.grain === "scalar"));
        setError(processingError);
      } catch (failure) { if (active) setError(readableError(failure)); }
      finally { inFlight.current = false; if (active) setBusy(false); }
    }
    void load();
    return () => { active = false; focused.current = false; if (timer) clearTimeout(timer); };
  }, [service, metrics, attempt, foregroundRefresh, readOnly]));
  async function replayable(key: string, command: (operationId: string) => Promise<unknown>) {
    const operationId = operations.current.get(key) ?? service.createOperationId();
    operations.current.set(key, operationId);
    await command(operationId);
    operations.current.delete(key);
  }
  async function run(action: () => Promise<void>, onFailure?: (message: string) => void) {
    if (inFlight.current || !focused.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (failure) {
      if (focused.current) {
        const message = readableError(failure);
        if (onFailure) onFailure(message); else setError(message);
      }
    } finally {
      inFlight.current = false;
      if (focused.current) setBusy(false);
    }
  }
  if (!snapshot)
    return error ? (
      <Status
        title="Couldn’t load adjustments"
        message={error}
        retry={() => {
          setError(null);
          retry((value) => value + 1);
        }}
      />
    ) : (
      <Loading />
    );
  const rules = Array.from(
    new Map(snapshot.rules.map((rule) => [rule.id, rule])).values(),
  );
  const parameters = Array.from(
    new Map(
      snapshot.plan.parameters.map((target) => [target.id, target]),
    ).values(),
  );
  const directMetric = evidenceMode === "session" ? workoutEvidenceMetrics.find(item => `${item.id}@1` === values.metric) : undefined;
  const incompatibleRecordedMetric = scopeSource === "recorded" && (directMetric?.id === "workout.avg-heart-rate" || directMetric?.id === "workout.avg-power");
  const metric = directMetric ? { ref: { id: directMetric.id, version: 1 }, unit: directMetric.unit, label: directMetric.label } : evidenceMode === "range" ? definitions.find(
    (definition) => keyOf(definition) === values.metric,
  ) : undefined;
  function editRule(id: string) {
    const rule = rules.find(item => item.id === id);
    if (!rule) { setError("This rule is no longer available. Reload the adjustment state."); return; }
    setEditingRule(rule);
    const isDirect = workoutEvidenceMetrics.some(item => item.id === rule.threshold.ref.id);
    setEvidenceMode(isDirect ? "session" : "range");
    setScopeSport(rule.scope?.sport ?? "any"); setScopeSource(isDirect && rule.scope?.source === "planned" ? "any" : rule.scope?.source ?? "any");
    setOperator(rule.threshold.operator);
    setValues({ metric: `${rule.threshold.ref.id}@${rule.threshold.ref.version}`, parameter: rule.parameterId, threshold: String(rule.threshold.threshold), delta: String(rule.deltaWatts), maxDelta: String(rule.maxDeltaWatts), minimum: String(rule.minWatts), maximum: String(rule.maxWatts), through: rule.throughLocalDate, from: rule.threshold.context.fromLocalDate, until: rule.threshold.context.toLocalDateExclusive, cooldown: String(rule.cooldownMinutes), age: String(rule.maxEventAgeMinutes), sessions: String(rule.threshold.minimumEligibleRows) });
    setError(null); setCreating(true);
  }
  const number = (field: keyof Values) =>
    values[field].trim() ? Number(values[field].replace(",", ".")) : NaN;
  async function refresh() {
    const next = await service.getState();
    if (focused.current) setSnapshot(next);
  }
  function input(field: keyof Values, label: string, decimal = false) {
    return (
      <Field label={label}>
        <Input
          accessibilityLabel={label}
          value={values[field]}
          onChangeText={(text) => change(field, text)}
          keyboardType={decimal ? "decimal-pad" : "default"}
          editable={!busy}
        />
      </Field>
    );
  }
  return (
    <>
      <Text muted>
        Rules can propose changes to future workouts. You review each change
        before applying it.
      </Text>
      <Section>
        <Text variant="heading" accessibilityRole="header">
          Saved rules
        </Text>
        {!rules.length && <Text muted>No rules yet.</Text>}
        {rules.map((rule) => {
          const completedMetric = workoutEvidenceMetrics.find(item => item.id === rule.threshold.ref.id);
          const definition = definitions.find(
            (item) =>
              keyOf(item) ===
              `${rule.threshold.ref.id}@${rule.threshold.ref.version}`,
          );
          return (
            <Section key={rule.id}>
              <Text>
                {completedMetric?.label ?? definition?.label ?? rule.threshold.ref.id} · v
                {rule.threshold.ref.version}
              </Text>
              <Text variant="small" muted>
                {completedMetric ? "Completed session" : `${rule.threshold.context.fromLocalDate} to ${rule.threshold.context.toLocalDateExclusive} (exclusive)`} ·{" "}
                {rule.deltaWatts} W adjustment
              </Text>
              {rule.scope ? <Text variant="small" muted>Scope · {rule.scope.sport ?? "any activity"} · {rule.scope.source ?? "any source"}</Text> : null}
              {!readOnly && !completedMetric && (
                <Button
                  label={`Run ${definition?.label ?? "rule"} now`}
                  disabled={busy}
                  secondary
                  onPress={() =>
                    void run(async () => {
                      await replayable(`check:${rule.id}`, (id) => service.queueManual(rule.id, id));
                      await service.evaluatePending();
                      await refresh();
                    })
                  }
                />
              )}
              {!readOnly ? <Button label="Edit rule" secondary disabled={busy} onPress={() => editRule(rule.id)} /> : null}
            </Section>
          );
        })}
        {!readOnly && (
          <Button
            label="Create rule"
            secondary
            disabled={busy || !parameters.length}
            onPress={() => { setEditingRule(null); setValues(emptyValues(zone)); setEvidenceMode("range"); setScopeSport("any"); setScopeSource("any"); setOperator("gte"); setError(null); setCreating(true); }}
          />
        )}
        {!parameters.length && (
          <Text muted variant="small">
            Add a power target in Training to use adjustments.
          </Text>
        )}
        {creating && (
          <Modal visible onRequestClose={() => { if (!busy) setCreating(false); }}>
          <Screen keyboard safeBottom>
            <Header title={editingRule ? `Edit rule · v${editingRule.version + 1}` : "Create rule"} />
            <ChoiceGroup label="Evidence source" value={evidenceMode} disabled={busy} options={[
              { value: "session", label: "The completed session" }, { value: "range", label: "A date-range metric" },
            ]} onChange={value => { setEvidenceMode(value); change("metric", ""); if (value === "session" && scopeSource === "planned") setScopeSource("any"); }} />
            <ChoiceGroup
              label={evidenceMode === "session" ? "Completed-session measurement" : "Metric version"}
              value={values.metric}
              disabled={busy}
              options={evidenceMode === "session" ? workoutEvidenceMetrics.map(item => ({ value: `${item.id}@1`, label: `${item.label} · ${item.unit}` })) : definitions.map((item) => ({
                value: keyOf(item),
                label: `${item.label} · ${item.unit} · v${item.ref.version}`,
              }))}
              onChange={(value) => change("metric", value)}
            />
            {evidenceMode === "session" ? <Text variant="small" muted>Session evidence can include duration, GPS-derived pace, and heart rate or power when a manual entry or connected sensor provides those measurements.</Text> : null}
            <ChoiceGroup
              label="Comparison"
              value={operator}
              disabled={busy}
              options={
                [
                  { value: "gte", label: "At least" },
                  { value: "lte", label: "At most" },
                  { value: "gt", label: "Above" },
                  { value: "lt", label: "Below" },
                ] as const
              }
              onChange={setOperator}
            />
            <ChoiceGroup label="Completion activity scope" value={scopeSport} disabled={busy} onChange={setScopeSport} options={[
              { value: "any", label: "Any activity" }, { value: "bike", label: "Cycling" },
              { value: "run", label: "Running" }, { value: "swim", label: "Swimming" },
              { value: "strength", label: "Strength" }, { value: "other", label: "Other" },
            ]} />
            <ChoiceGroup label="Completion source" value={scopeSource} disabled={busy} onChange={setScopeSource} options={[
              { value: "any", label: "Any source" }, { value: "manual", label: "Manually logged session" },
              { value: "recorded", label: "Recorded session" }, ...(evidenceMode === "range" ? [{ value: "planned" as const, label: "Completed planned workout" }] : []),
            ]} />
            <Text variant="small" muted>{evidenceMode === "session" ? "Use the measurement from the triggering manually logged or recorded session. Missing measurements do not produce a change." : "These choices restrict triggering completions. They do not change the metric’s evidence window."}</Text>
            {incompatibleRecordedMetric ? <Text variant="small">This measurement is unavailable for recorded-only sessions. Choose manually logged sessions or any source to save this rule.</Text> : null}
            {input(
              "threshold",
              `Threshold${metric ? ` (${metric.unit})` : ""}`,
              true,
            )}
            {evidenceMode === "range" ? <>
              {input("from", "Evidence from date (YYYY-MM-DD)")}
              {input("until", "Evidence until date, exclusive (YYYY-MM-DD)")}
              {input("sessions", "Minimum contributing sessions", true)}
            </> : null}
            <ChoiceGroup
              label="Power target"
              value={values.parameter}
              disabled={busy}
              options={parameters.map((item) => ({
                value: item.id,
                label: `${item.name} · ${item.valueWatts} W`,
              }))}
              onChange={(value) => change("parameter", value)}
            />
            {input("delta", "Proposed change (W, signed)")}
            {input("maxDelta", "Maximum change per proposal (W)", true)}
            {input("minimum", "Lowest allowed target (W)", true)}
            {input("maximum", "Highest allowed target (W)", true)}
            {input("through", "Last eligible workout date (YYYY-MM-DD)")}
            {input("cooldown", "Cooldown between proposals (minutes)", true)}
            {input("age", "Maximum queued event age (minutes)", true)}
            <Text muted variant="small">
              {evidenceMode === "session" ? "This rule waits for a completed session. It cannot be run manually without that session." : "Recording coverage is unknown. This rule uses measurements from captured sessions within the chosen dates."}
            </Text>
            <Button
              label={editingRule ? "Save new rule version" : "Save rule"}
              disabled={busy || !metric || !values.parameter || incompatibleRecordedMetric}
              onPress={() =>
                void run(async () => {
                  if (!metric) return;
                  const today = dateFieldToday(zone);
                  await service.registerRule(
                    {
                      schemaVersion: 1,
                      ...((scopeSport !== "any" || scopeSource !== "any") ? { scope: {
                        ...(scopeSport !== "any" ? { sport: scopeSport } : {}),
                        ...(scopeSource !== "any" ? { source: scopeSource } : {}),
                      } } : {}),
                      id: editingRule?.id ?? `rule-${snapshot.revision + 1}`,
                      version: editingRule ? editingRule.version + 1 : 1,
                      threshold: {
                        ref: metric.ref,
                        unit: metric.unit,
                        context: {
                          fromLocalDate: evidenceMode === "session" ? today : values.from.trim(),
                          toLocalDateExclusive: evidenceMode === "session" ? shiftDateField(today, 1) : values.until.trim(),
                        },
                        operator,
                        threshold: number("threshold"),
                        minimumEligibleRows: evidenceMode === "session" ? 1 : number("sessions"),
                      },
                      parameterId: values.parameter,
                      deltaWatts: number("delta"),
                      maxDeltaWatts: number("maxDelta"),
                      minWatts: number("minimum"),
                      maxWatts: number("maximum"),
                      throughLocalDate: values.through.trim(),
                      cooldownMinutes: number("cooldown"),
                      maxEventAgeMinutes: number("age"),
                    },
                    snapshot.revision,
                  );
                  setCreating(false);
                  setEditingRule(null);
                  await refresh();
                })
              }
            />
            <FormError message={error} />
            <Button label="Cancel rule edit" secondary disabled={busy} onPress={() => setCreating(false)} />
          </Screen>
          </Modal>
        )}
      </Section>
      <Divider />
      <Section>
        <Text variant="heading" accessibilityRole="header">
          Proposals
        </Text>
        {!snapshot.proposals.length && (
          <Text muted>No proposals to review.</Text>
        )}
        {snapshot.proposals.slice().reverse().map(proposal => <ProposalCard
          key={proposal.id + ":" + snapshot.revision}
          proposal={proposal} snapshot={snapshot} definitions={definitions}
          service={service} readOnly={readOnly} busy={busy}
          run={run} replayable={replayable} refresh={refresh}
          onEditRule={() => editRule(proposal.rule.id)}
        />)}
      </Section>
      <Section>
        <Text variant="heading" accessibilityRole="header">
          Recent checks
        </Text>
        {snapshot.queueLimit && (
          <Text muted>
            Adjustment history is full. {snapshot.queueLimit.skippedCompletions} completed{" "}
            {snapshot.queueLimit.skippedCompletions === 1 ? "workout was" : "workouts were"} saved without queuing an adjustment check.
          </Text>
        )}
        {snapshot.events.reduce((count, event) => count + event.rules.length, 0) > snapshot.evaluations.length && (
          <Text muted>Some checks are pending. You can try them again here.</Text>
        )}
        {snapshot.evaluations
          .slice(-10)
          .reverse()
          .map((item) => (
            <Text
              variant="small"
              key={`${item.eventId}:${item.rule.id}@${item.rule.version}`}
            >
              Rule {item.rule.id} v{item.rule.version} · {evaluationOutcomeLabel(item.outcome)} ·{" "}
              {item.evaluatedAt.slice(0, 10)}
            </Text>
          ))}
        {!readOnly && (
          <Button
            label="Resume pending checks"
            secondary
            disabled={busy}
            onPress={() =>
              void run(async () => {
                await service.evaluatePending();
                await refresh();
              })
            }
          />
        )}
      </Section>
      <FormError message={error} />
      {error && (
        <Button
          label="Reload adjustment state"
          secondary
          disabled={busy}
          onPress={() => void run(refresh)}
        />
      )}
    </>
  );
}
