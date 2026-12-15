import React, { useEffect, useRef, useState } from "react";
import { router } from "expo-router";
import type {
  MetricCatalogSnapshot,
  MetricExpression,
  MetricPort,
  MetricReduction,
  MetricResult,
  MetricUnit,
} from "../../contracts/metrics";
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
import type { ThresholdRulePort } from "../../contracts/thresholdRule";
import { ThresholdPanel } from "./ThresholdPanel";
import {
  dateFieldToday,
  readableError,
  shiftDateField,
} from "../../presentation/dateFields";

const reductions: readonly {
  value: MetricReduction;
  label: string;
  unit: MetricUnit;
}[] = [
  { value: "countSessions", label: "Count recorded sessions", unit: "count" },
  { value: "sumDistance", label: "Total recorded distance", unit: "m" },
  { value: "meanPower", label: "Mean session power", unit: "W" },
  { value: "meanHeartRate", label: "Mean session heart rate", unit: "bpm" },
];

const calculations = [
  { value: "reduce", label: "Summarize sessions" },
  { value: "add", label: "Add two metrics" },
  { value: "subtract", label: "Subtract two metrics" },
  { value: "divide", label: "Divide two metrics" },
] as const;
type Calculation = (typeof calculations)[number]["value"];

function resultText(result: MetricResult): string {
  if (result.status === "ready") {
    const value = result.value.toLocaleString("en", {
      maximumFractionDigits: 2,
    });
    return result.unit === "count" || result.unit === "ratio"
      ? value
      : `${value} ${result.unit}`;
  }
  if (result.status === "missing")
    return "No matching sessions contain this measurement.";
  if (result.status === "insufficient")
    return "Use a shorter date range to include every matching session.";
  if (result.status === "stale")
    return "The journal changed. Calculate again for the latest result.";
  switch (result.reason) {
    case "division-by-zero":
      return "This calculation divides by zero.";
    case "unknown-definition":
      return "This metric version is unavailable.";
    case "incompatible-grain":
      return "Open the dashboard to view this series.";
    case "invalid-sample":
      return "A matching session contains an invalid measurement.";
    case "non-finite-value":
      return "This calculation did not produce a finite value.";
  }
}

export function MetricsScreen() {
  const { state, reload } = useApp();
  return (
    <Screen keyboard safeBottom>
      <Header
        title="Metrics"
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
        <MetricWorkspace
          service={state.runtime.metrics}
          rules={state.runtime.thresholdRules}
          timeZone={state.runtime.timeZone}
          readOnly={state.runtime.synthetic}
        />
      )}
    </Screen>
  );
}

function MetricWorkspace({
  service,
  rules,
  timeZone,
  readOnly,
}: {
  service: MetricPort;
  rules: ThresholdRulePort;
  timeZone: string;
  readOnly: boolean;
}) {
  const [catalog, setCatalog] = useState<MetricCatalogSnapshot | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [selected, setSelected] = useState("");
  const [result, setResult] = useState<MetricResult | null>(null);
  const [from, setFrom] = useState(() =>
    shiftDateField(dateFieldToday(timeZone), -29),
  );
  const [until, setUntil] = useState(() =>
    shiftDateField(dateFieldToday(timeZone), 1),
  );
  const [adding, setAdding] = useState(false);
  const [label, setLabel] = useState("");
  const [reduction, setReduction] = useState<MetricReduction>("countSessions");
  const [calculation, setCalculation] = useState<Calculation>("reduce");
  const [leftKey, setLeftKey] = useState("");
  const [rightKey, setRightKey] = useState("");

  useEffect(() => {
    let active = true;
    void service
      .list()
      .then((snapshot) => {
        if (active) setCatalog(snapshot);
      })
      .catch((failure: unknown) => {
        if (active) setError(readableError(failure));
      });
    return () => {
      active = false;
    };
  }, [attempt, service]);

  async function run(action: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (failure) {
      setError(readableError(failure));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  if (!catalog) {
    return error ? (
      <Status
        title="Couldn’t load metrics"
        message={error}
        retry={() => {
          setError(null);
          setAttempt((count) => count + 1);
        }}
      />
    ) : (
      <Loading />
    );
  }

  const key = (ref: { id: string; version: number }) =>
    `${ref.id}@${ref.version}`;
  const scalars = catalog.definitions.filter(
    (metric) => metric.schemaVersion === 1 || metric.grain === "scalar",
  );
  const definition =
    scalars.find(({ ref }) => key(ref) === selected) ?? scalars[0];
  const left = scalars.find((metric) => key(metric.ref) === leftKey);
  const right = scalars.find((metric) => key(metric.ref) === rightKey);
  const metricOptions = scalars.map((metric) => ({
    value: key(metric.ref),
    label: `${metric.label} · ${metric.unit} · v${metric.ref.version}`,
  }));
  const canSave =
    calculation === "reduce" || (!!left && !!right && left.unit === right.unit);
  return (
    <>
      {readOnly && (
        <Text variant="small" muted>
          Read-only development examples.
        </Text>
      )}
      <Section>
        <ChoiceGroup
          label="Metric"
          value={definition ? key(definition.ref) : ""}
          options={scalars.map((metric) => ({
            value: key(metric.ref),
            label: `${metric.label} · v${metric.ref.version}`,
          }))}
          disabled={busy}
          onChange={(value) => {
            setSelected(value);
            setResult(null);
          }}
        />
        <Field label="From date">
          <Input
            accessibilityLabel="From date, year month day"
            value={from}
            placeholder="YYYY-MM-DD"
            editable={!busy}
            onChangeText={(value) => {
              setFrom(value);
              setResult(null);
            }}
          />
        </Field>
        <Field label="Until date" hint="The end date is excluded.">
          <Input
            accessibilityLabel="Until date, year month day"
            value={until}
            placeholder="YYYY-MM-DD"
            editable={!busy}
            onChangeText={(value) => {
              setUntil(value);
              setResult(null);
            }}
          />
        </Field>
        <Button
          label={busy ? "Working…" : "Calculate"}
          disabled={busy || !definition}
          onPress={() => {
            if (definition)
              void run(async () =>
                setResult(
                  await service.evaluate(definition.ref, {
                    fromLocalDate: from.trim(),
                    toLocalDateExclusive: until.trim(),
                  }),
                ),
              );
          }}
        />
        {result && (
          <>
            <Text variant="heading" accessibilityLiveRegion="polite">
              {resultText(result)}
            </Text>
            <Text variant="small" muted>
              {result.eligibleSampleCount} contributing sessions out of{" "}
              {result.evaluatedSampleCount}. Recording coverage is unknown.
            </Text>
          </>
        )}
      </Section>
      {!readOnly && (
        <Section>
          <Divider />
          <Button
            label={adding ? "Close metric editor" : "Create a metric"}
            secondary
            disabled={busy}
            onPress={() => setAdding(!adding)}
          />
          {adding && (
            <>
              <Field label="Name">
                <Input
                  accessibilityLabel="Metric name"
                  value={label}
                  onChangeText={setLabel}
                  editable={!busy}
                  maxLength={80}
                />
              </Field>
              <ChoiceGroup
                label="Calculation"
                value={calculation}
                options={calculations}
                disabled={busy}
                onChange={setCalculation}
              />
              {calculation === "reduce" ? (
                <ChoiceGroup
                  label="Session summary"
                  value={reduction}
                  options={reductions}
                  disabled={busy}
                  onChange={setReduction}
                />
              ) : (
                <>
                  <ChoiceGroup
                    label="First metric"
                    value={leftKey}
                    options={metricOptions}
                    disabled={busy}
                    onChange={setLeftKey}
                  />
                  <ChoiceGroup
                    label="Second metric"
                    value={rightKey}
                    options={metricOptions}
                    disabled={busy}
                    onChange={setRightKey}
                  />
                  {!canSave && (
                    <Text variant="small" muted>
                      Choose two metrics with matching units.
                    </Text>
                  )}
                </>
              )}
              <Button
                label="Save metric"
                disabled={busy || !label.trim() || !canSave}
                onPress={() =>
                  void run(async () => {
                    const operation = reductions.find(
                      (option) => option.value === reduction,
                    )!;
                    let unit: MetricUnit = operation.unit;
                    let expression: MetricExpression = {
                      kind: "reduce",
                      operation: reduction,
                    };
                    if (calculation !== "reduce") {
                      if (!left || !right) return;
                      unit = calculation === "divide" ? "ratio" : left.unit;
                      expression = {
                        kind: calculation,
                        left: { kind: "reference", ref: left.ref },
                        right: { kind: "reference", ref: right.ref },
                      };
                    }
                    const next = await service.install(catalog.revision, [
                      {
                        schemaVersion: 1,
                        ref: {
                          id: `custom.metric-${catalog.revision + 1}`,
                          version: 1,
                        },
                        label: label.trim(),
                        origin: "manual",
                        unit,
                        expression,
                      },
                    ]);
                    setCatalog(next);
                    setSelected(`custom.metric-${catalog.revision + 1}@1`);
                    setResult(null);
                    setLabel("");
                    setAdding(false);
                  })
                }
              />
            </>
          )}
        </Section>
      )}
      <FormError message={error} />
      {result?.unit && (
        <ThresholdPanel
          key={JSON.stringify([
            result.ref,
            result.context,
            result.inputRevision,
          ])}
          ratio={result}
          rules={rules}
        />
      )}
    </>
  );
}
