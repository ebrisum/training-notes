import React, { useEffect, useMemo, useRef, useState } from "react";
import { StyleSheet, View, useWindowDimensions } from "react-native";
import { Redirect, router, useLocalSearchParams } from "expo-router";
import type {
  DashboardModule,
  DashboardSnapshot,
  DashboardPort,
} from "../../contracts/dashboard";
import type {
  DashboardPlacement,
  DashboardPlacementPreview,
  DashboardPlacementTarget,
} from "../../contracts/dashboardLayout";
import type { Sport } from "../../contracts";
import type { PersonalDashboardDefault } from "../../contracts/personalDashboards";
import type {
  MetricContext,
  MetricOutputPort,
  MetricOutputResult,
} from "../../contracts/metrics";
import type {
  RecipePort,
  RecipeWorkspace,
} from "../../contracts/recipeInstallation";
import type { ThresholdRulePort } from "../../contracts/thresholdRule";
import { ThresholdPanel } from "../metrics";
import {
  Button,
  ChoiceGroup,
  Field,
  FormError,
  Header,
  Input,
  Loading,
  RecordButton,
  Screen,
  Section,
  Status,
  Text,
  tokens,
  useTheme,
} from "../../design-system";
import { addDashboardModule, dashboardModules } from "../../domain/dashboard";
import {
  dashboardReadingOrder,
  dashboardWidgetDimensions,
  previewDashboardPlacement,
  DASHBOARD_COLUMNS,
  DASHBOARD_MAX_ROWS,
} from "../../domain/dashboardLayout";
import { dashboardGestureTarget } from "../../domain/dashboardGestures";
import { useApp } from "../../presentation";
import {
  dateFieldToday,
  readableError,
  shiftDateField,
} from "../../presentation/dateFields";
import { SeriesPlot } from "./SeriesPlot";
import {
  DashboardGestureTile,
  type WidgetGestureMode,
} from "./DashboardGestureTile";
import {
  useDashboardGestureScroll,
  type WidgetGestureViewport,
} from "./useDashboardGestureScroll";

type Props = {
  dashboard: DashboardPort;
  outputs: MetricOutputPort;
  rules: ThresholdRulePort;
  timeZone: string;
  readOnly: boolean;
  modules?: readonly DashboardModule[];
  viewport?: WidgetGestureViewport;
  canGesture?: boolean;
};
interface GestureDraft {
  base: readonly DashboardPlacement[];
  item: DashboardPlacement;
  mode: WidgetGestureMode;
  module: DashboardModule;
  target: DashboardPlacementTarget;
  result: DashboardPlacementPreview;
  columnPitch: number;
  rowPitch: number;
}
const sports = [
  { value: "all", label: "All activities" },
  { value: "bike", label: "Cycling" },
  { value: "run", label: "Running" },
  { value: "swim", label: "Swimming" },
  { value: "strength", label: "Strength" },
  { value: "other", label: "Other" },
] as const;
const refKey = (ref: { id: string; version: number }) =>
  `${ref.id}@${ref.version}`;

export function DashboardScreen({ selection, dashboardTitle, onChooseDashboard }: { selection?: PersonalDashboardDefault; dashboardTitle?: string; onChooseDashboard?: () => void } = {}) {
  const { state, reload } = useApp();
  const { viewport, canGesture, scrollViewProps } = useDashboardGestureScroll();
  const params = useLocalSearchParams<{
    recipe?: string;
    personal?: string;
    title?: string;
  }>();
  const recipe = selection ? selection.kind === "recipe" ? selection.digest : undefined : params.recipe;
  const personal = selection ? selection.kind === "personal" ? selection.id : undefined : params.personal;
  const title = dashboardTitle ?? params.title;
  const catalogue =
    state.status === "ready" ? state.runtime.personalDashboards : null;
  const personalDashboard = useMemo(
    () =>
      typeof personal === "string" ? catalogue?.open(personal) : undefined,
    [catalogue, personal],
  );
  if (typeof recipe !== "string" && typeof personal !== "string")
    return <Redirect href="/dashboards" />;
  return (
    <Screen keyboard safeBottom scrollViewProps={scrollViewProps}>
      <Header
        title={
          typeof title === "string"
            ? title.slice(0, 72)
            : "Dashboard"
        }
        action={
          <RecordButton disabled={state.status !== "ready" || state.runtime.synthetic || !state.runtime.recording} onPress={() => router.push("/recording")} />
        }
      />
      <Button label={onChooseDashboard ? "Choose or manage dashboards" : "Back"} secondary onPress={() => onChooseDashboard ? onChooseDashboard() : router.canGoBack() ? router.back() : router.replace("/dashboards")} />
      {state.status === "loading" ? (
        <Loading />
      ) : state.status === "error" ? (
        <Status title="Couldn’t open your journal" retry={reload} />
      ) : typeof recipe === "string" ? (
        <InstalledDashboard
          key={recipe}
          digest={recipe}
          recipes={state.runtime.recipes}
          timeZone={state.runtime.timeZone}
          rules={state.runtime.thresholdRules}
        />
      ) : personalDashboard ? (
        <DashboardWorkspace
          key={personal}
          dashboard={personalDashboard}
          outputs={state.runtime.outputs}
          rules={state.runtime.thresholdRules}
          timeZone={state.runtime.timeZone}
          readOnly={state.runtime.synthetic}
          viewport={viewport}
          canGesture={canGesture}
        />
      ) : null}
    </Screen>
  );
}

function InstalledDashboard({
  digest,
  recipes,
  rules,
  timeZone,
}: {
  digest: string;
  recipes: RecipePort;
  rules: ThresholdRulePort;
  timeZone: string;
}) {
  const [workspace, setWorkspace] = useState<RecipeWorkspace>();
  const [error, setError] = useState<string>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let active = true;
    void recipes.getWorkspace(digest).then(
      (result) => {
        if (active) setWorkspace(result);
      },
      (failure) => {
        if (active) setError(readableError(failure));
      },
    );
    return () => {
      active = false;
    };
  }, [digest, recipes, attempt]);
  if (error)
    return (
      <Status
        title="Couldn’t open this recipe"
        message={error}
        retry={() => {
          setError(undefined);
          retry((current) => current + 1);
        }}
      />
    );
  if (!workspace) return <Loading />;
  return (
    <>
      <Text accessibilityRole="header" variant="heading">
        {workspace.title}
      </Text>
      <DashboardWorkspace
        {...workspace}
        rules={rules}
        timeZone={timeZone}
        readOnly
      />
    </>
  );
}

function DashboardWorkspace({
  dashboard,
  outputs,
  rules,
  timeZone,
  readOnly,
  modules = dashboardModules,
  viewport,
  canGesture = false,
}: Props) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const [snapshot, setSnapshot] = useState<DashboardSnapshot | null>(null);
  const [draft, setDraft] = useState<readonly DashboardPlacement[] | null>(
    null,
  );
  const [history, setHistory] = useState<
    readonly (readonly DashboardPlacement[])[]
  >([]);
  const [from, setFrom] = useState(() =>
    shiftDateField(dateFieldToday(timeZone), -29),
  );
  const [until, setUntil] = useState(() =>
    shiftDateField(dateFieldToday(timeZone), 1),
  );
  const [results, setResults] = useState<readonly MetricOutputResult[]>([]);
  const [sport, setSport] = useState<Sport | "all">("all");
  const [paired, setPaired] = useState(false);
  const [width, setWidth] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, retry] = useState(0);
  const inFlight = useRef(false);
  const gestureRef = useRef<GestureDraft | null>(null);
  const [gesture, setGesture] = useState<GestureDraft | null>(null);

  useEffect(() => {
    let active = true;
    void dashboard
      .load()
      .then((value) => {
        if (!active) return;
        setSnapshot(value);
        setSport(value.context?.sport ?? "all");
        if (value.context) {
          setFrom(value.context.fromLocalDate);
          setUntil(value.context.toLocalDateExclusive);
        }
      })
      .catch((failure) => {
        if (active) setError(readableError(failure));
      });
    return () => {
      active = false;
    };
  }, [dashboard, attempt]);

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
  const context = (): MetricContext => ({
    fromLocalDate: from.trim(),
    toLocalDateExclusive: until.trim(),
    ...(sport === "all" ? {} : { sport }),
    ...(snapshot?.context?.tags ? { tags: snapshot.context.tags } : {}),
  });
  function changeLayout(
    change: (
      items: readonly DashboardPlacement[],
    ) => readonly DashboardPlacement[],
  ) {
    if (!draft || gestureRef.current) return;
    try {
      const next = change(draft);
      setHistory((previous) => [...previous.slice(-19), draft]);
      setDraft(next);
      setError(null);
    } catch (failure) {
      setError(readableError(failure));
    }
  }
  if (!snapshot)
    return error ? (
      <Status
        title="Couldn’t load the dashboard"
        message={error}
        retry={() => {
          setError(null);
          retry((value) => value + 1);
        }}
      />
    ) : (
      <Loading />
    );
  const ordered = dashboardReadingOrder(draft ?? snapshot.placements);
  if (!ordered.length && !draft && !readOnly)
    return (
      <Section>
        <Text variant="heading" accessibilityRole="header">
          Add your first module
        </Text>
        <Text muted>
          Choose what to see on this dashboard. You can move and resize the
          modules once they’re added.
        </Text>
        <Button
          label="Choose modules"
          onPress={() => {
            setDraft(snapshot.placements);
            setHistory([]);
          }}
        />
      </Section>
    );
  const fullWidth =
    width <= tokens.space.sm * (DASHBOARD_COLUMNS - 1) ||
    fontScale >= tokens.layout.largeTextScale;
  const gap = tokens.space.sm;
  const column = (width - gap * (DASHBOARD_COLUMNS - 1)) / DASHBOARD_COLUMNS;
  const row = tokens.layout.dashboardRow;
  const visible = gesture?.result.placements ?? ordered;
  const lastRow = Math.max(
    0,
    ...visible.map(
      (item) => item.y + dashboardWidgetDimensions(item.size).height,
    ),
  );
  const previewRows = gesture
    ? Math.min(DASHBOARD_MAX_ROWS, lastRow + 1)
    : lastRow;
  const moduleById = (id: string, version: number) =>
    modules.find((item) => item.id === id && item.version === version)!;

  function beginWidgetGesture(
    item: DashboardPlacement,
    module: DashboardModule,
    mode: WidgetGestureMode,
  ) {
    if (
      !canGesture ||
      readOnly ||
      fullWidth ||
      inFlight.current ||
      gestureRef.current
    )
      return false;
    const base = draft ?? snapshot!.placements;
    const next: GestureDraft = {
      base,
      item,
      mode,
      module,
      target: { x: item.x, y: item.y, size: item.size },
      result: { status: "ready", placements: base },
      columnPitch: column + gap,
      rowPitch: row + gap,
    };
    gestureRef.current = next;
    setGesture(next);
    setError(null);
    if (!draft) {
      setDraft(base);
      setHistory([]);
    }
    return true;
  }

  function updateWidgetGesture(dx: number, dy: number) {
    const current = gestureRef.current;
    if (!current) return;
    const target = dashboardGestureTarget(
      current.item,
      current.mode,
      dx,
      dy,
      current.columnPitch,
      current.rowPitch,
      current.module.sizes,
    );
    const previous = current.target;
    if (
      target.x === previous.x &&
      target.y === previous.y &&
      target.size === previous.size
    )
      return;
    const next = {
      ...current,
      target,
      result: previewDashboardPlacement(current.base, current.item.id, target),
    };
    gestureRef.current = next;
    setGesture(next);
  }

  function endWidgetGesture(commit: boolean) {
    const current = gestureRef.current;
    if (!current) return;
    gestureRef.current = null;
    setGesture(null);
    if (!commit) return;
    if (current.result.status !== "ready") {
      setError("That change cannot fit.");
      return;
    }
    const { item, target } = current;
    if (target.x === item.x && target.y === item.y && target.size === item.size)
      return;
    setHistory((previous) => [...previous.slice(-19), current.base]);
    setDraft(current.result.placements);
  }
  const ratioModule = modules.find(
    (module) => module.id === "power-heart-rate",
  );
  const ratio =
    ratioModule &&
    results.find(
      (result) => refKey(result.ref) === refKey(ratioModule.metricRef),
    );
  const pairedSeries = [
    ["power", "W"],
    ["heart-rate", "bpm"],
  ].flatMap(([id, unit]) => {
    const module = modules.find((item) => item.id === id);
    if (!module) return [];
    const result = results.find(
      (item) => refKey(item.ref) === refKey(module.metricRef),
    );
    return result && "points" in result && result.unit === unit
      ? [{ label: module.label, result }]
      : [];
  });
  return (
    <>
      <Section>
        <Field label="From date">
          <Input
            accessibilityLabel="From date, year month day"
            placeholder="YYYY-MM-DD"
            value={from}
            editable={!busy && !draft}
            onChangeText={(text) => {
              setFrom(text);
              setResults([]);
            }}
          />
        </Field>
        <Field label="Until date" hint="The end date is excluded.">
          <Input
            accessibilityLabel="Until date, year month day"
            placeholder="YYYY-MM-DD"
            value={until}
            editable={!busy && !draft}
            onChangeText={(text) => {
              setUntil(text);
              setResults([]);
            }}
          />
        </Field>
        <ChoiceGroup
          label="Activity"
          options={sports}
          value={sport}
          disabled={busy || !!draft}
          onChange={(value) => {
            setSport(value);
            setResults([]);
          }}
        />
        <Button
          label="Calculate dashboard"
          disabled={busy || !!draft}
          onPress={() =>
            void run(async () => {
              setResults(
                await outputs.evaluateOutputs(
                  modules.map((module) => module.metricRef),
                  context(),
                ),
              );
            })
          }
        />
        {results[0] && (
          <Text variant="small" muted>
            Showing {results[0].context.fromLocalDate} to{" "}
            {results[0].context.toLocalDateExclusive} (exclusive).
          </Text>
        )}
      </Section>
      {pairedSeries.length === 2 && !draft && (
        <Section>
          <Button
            label={
              paired
                ? "Hide paired power and heart rate"
                : "Show paired power and heart rate"
            }
            secondary
            onPress={() => setPaired(!paired)}
          />
          {paired &&
            pairedSeries.map(({ label, result }) => (
              <SeriesPlot
                key={refKey(result.ref)}
                label={label}
                unit={result.unit ?? ""}
                points={result.points}
              />
            ))}
        </Section>
      )}
      {!readOnly && !fullWidth && (
        <Text variant="small" muted>
          {draft
            ? "Hold and drag a widget to move it. Drag the corner to resize."
            : "Hold a widget to start rearranging."}
        </Text>
      )}
      <View
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        style={
          fullWidth
            ? styles.stack
            : { height: previewRows ? (row + gap) * previewRows - gap : 0 }
        }
      >
        {ordered.map((item) => {
          const module = moduleById(item.moduleId, item.moduleVersion);
          const shown =
            visible.find((placement) => placement.id === item.id) ?? item;
          const dimensions = dashboardWidgetDimensions(shown.size);
          const selected = gesture?.item.id === item.id;
          const result = results.find(
            (value) => refKey(value.ref) === refKey(module.metricRef),
          );
          return (
            <DashboardGestureTile
              key={item.id}
              enabled={canGesture && !fullWidth && !readOnly && !busy}
              resize={
                !fullWidth && !!draft && !readOnly && module.sizes.length > 1
              }
              viewport={viewport}
              begin={(mode) => beginWidgetGesture(item, module, mode)}
              update={updateWidgetGesture}
              end={endWidgetGesture}
              style={[
                styles.tile,
                {
                  backgroundColor: theme.surface,
                  borderColor: selected ? theme.forest : theme.border,
                },
                fullWidth
                  ? null
                  : {
                      position: "absolute",
                      width:
                        column * dimensions.width +
                        gap * (dimensions.width - 1),
                      left: shown.x * (column + gap),
                      top: shown.y * (row + gap),
                      height:
                        row * dimensions.height + gap * (dimensions.height - 1),
                    },
              ]}
            >
              <Text variant="heading" accessibilityRole="header">
                {module.label}
              </Text>
              {result ? (
                "points" in result ? (
                  <SeriesPlot
                    label={module.label}
                    unit={result.unit ?? ""}
                    points={result.points}
                  />
                ) : result.status === "ready" ? (
                  <Text>
                    {result.value.toFixed(2)} {result.unit} ·{" "}
                    {result.eligibleSampleCount}{" "}
                    {result.ref.id === "native.mean-paired-power-heart-rate"
                      ? "paired"
                      : "contributing"}{" "}
                    {result.eligibleSampleCount === 1 ? "session" : "sessions"}
                  </Text>
                ) : (
                  <Text muted variant="small">
                    {result.reason.replaceAll("-", " ")}
                  </Text>
                )
              ) : (
                <Text muted variant="small">
                  Calculate to see this view.
                </Text>
              )}
            </DashboardGestureTile>
          );
        })}
      </View>
      {!ordered.length && (
        <Text muted>
          {readOnly
            ? "This dashboard has no modules."
            : "Add a module to start your dashboard."}
        </Text>
      )}
      {!readOnly &&
        (!draft ? (
          <Button
            label="Edit dashboard"
            secondary
            disabled={busy}
            onPress={() => {
              setDraft(snapshot.placements);
              setHistory([]);
            }}
          />
        ) : (
          <Section>
            <Text variant="heading" accessibilityRole="header">
              Edit placements
            </Text>
            {modules.map((module) => (
              <Button
                key={module.id}
                label={`Add ${module.label}`}
                secondary
                disabled={busy || !!gesture}
                onPress={() =>
                  changeLayout((items) => addDashboardModule(items, module.id))
                }
              />
            ))}
            {ordered.map((item, index) => {
              const module = moduleById(item.moduleId, item.moduleVersion);
              const label = `${module.label}, widget ${index + 1}`;
              function reposition(x: number, y: number, size = item.size) {
                changeLayout((items) => {
                  const next = previewDashboardPlacement(items, item.id, {
                    x,
                    y,
                    size,
                  });
                  if (next.status !== "ready")
                    throw new Error("That change cannot fit.");
                  return next.placements;
                });
              }
              return (
                <View style={styles.stack} key={item.id}>
                  <Text variant="heading">{module.label}</Text>
                  <ChoiceGroup
                    label={`Size for ${label}`}
                    value={item.size}
                    options={module.sizes.map((size) => ({
                      value: size,
                      label: size,
                    }))}
                    disabled={busy || !!gesture}
                    onChange={(size) =>
                      reposition(
                        Math.min(
                          item.x,
                          4 - dashboardWidgetDimensions(size).width,
                        ),
                        item.y,
                        size,
                      )
                    }
                  />
                  {[-1, 1].map((delta) => {
                    const neighbor = ordered[index + delta];
                    return (
                      <Button
                        key={delta}
                        label={`Move ${label} ${delta < 0 ? "up" : "down"}`}
                        secondary
                        disabled={busy || !!gesture || !neighbor}
                        onPress={() => {
                          if (neighbor)
                            reposition(
                              Math.min(
                                neighbor.x,
                                4 - dashboardWidgetDimensions(item.size).width,
                              ),
                              neighbor.y,
                            );
                        }}
                      />
                    );
                  })}
                  <Button
                    label={`Remove ${label}`}
                    secondary
                    disabled={busy || !!gesture}
                    onPress={() =>
                      changeLayout((items) =>
                        items.filter((value) => value.id !== item.id),
                      )
                    }
                  />
                </View>
              );
            })}
            <Button
              label="Undo last layout change"
              secondary
              disabled={busy || !!gesture || !history.length}
              onPress={() => {
                setDraft(history.at(-1) ?? draft);
                setHistory(history.slice(0, -1));
              }}
            />
            <Button
              label="Done"
              disabled={busy || !!gesture}
              onPress={() =>
                void run(async () => {
                  if (gestureRef.current) return;
                  setSnapshot(
                    await dashboard.save({
                      ...snapshot,
                      placements: draft,
                      context: context(),
                    }),
                  );
                  setDraft(null);
                  setHistory([]);
                })
              }
            />
            <Button
              label="Cancel layout edits"
              secondary
              disabled={busy || !!gesture}
              onPress={() => {
                setDraft(null);
                setHistory([]);
                setError(null);
              }}
            />
          </Section>
        ))}
      {ratio?.unit && !("points" in ratio) && !draft && (
        <ThresholdPanel
          key={JSON.stringify([ratio.ref, ratio.context, ratio.inputRevision])}
          ratio={ratio}
          rules={rules}
        />
      )}
      <FormError message={error} />
      {error && draft && (
        <Button
          label="Discard edits and reload dashboard"
          secondary
          disabled={busy}
          onPress={() => {
            setDraft(null);
            setHistory([]);
            setResults([]);
            setSnapshot(null);
            setError(null);
            retry((value) => value + 1);
          }}
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  stack: { gap: tokens.space.sm },
  tile: {
    borderWidth: tokens.layout.border,
    borderRadius: tokens.radius.button,
    padding: tokens.space.md,
    gap: tokens.space.sm,
  },
});
