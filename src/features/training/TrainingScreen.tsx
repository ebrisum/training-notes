import React, { useEffect, useRef, useState } from "react";
import { Alert, Modal, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import type {
  PlanSnapshot,
  TrainingParameterVersion,
  TrainingPort,
  WorkoutRevision,
} from "../../contracts/training";
import { cleanPlanTitle, isCalendarDate } from "../../domain";
import {
  Button,
  Divider,
  Field,
  FormError,
  Header,
  Input,
  Loading,
  Screen,
  Section,
  Status,
  Tag,
  Text,
  sharedStyles,
} from "../../design-system";
import { useApp } from "../../presentation";
import { dateFieldToday, readableError } from "../../presentation/dateFields";
import { Prescription, WorkoutForm } from "./WorkoutForm";

function latestById<T extends { id: string }>(
  entries: readonly T[],
  revision: (value: T) => number,
): T[] {
  const latest = new Map<string, T>();
  for (const entry of entries) {
    const previous = latest.get(entry.id);
    if (!previous || revision(entry) > revision(previous))
      latest.set(entry.id, entry);
  }
  return [...latest.values()];
}

export function TrainingScreen() {
  const { date } = useLocalSearchParams<{ date?: string }>();
  const { state, reload } = useApp();
  return (
    <Screen keyboard safeBottom>
      <Header
        title="Training"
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
        <TrainingWorkspace
          key={typeof date === "string" ? date : "library"}
          initialDate={
            isCalendarDate(date) ? date : dateFieldToday(state.runtime.timeZone)
          }
          focusDate={isCalendarDate(date)}
          timeZone={state.runtime.timeZone}
          service={state.runtime.training}
          readOnly={state.runtime.synthetic}
        />
      )}
    </Screen>
  );
}

function TrainingWorkspace({
  initialDate,
  focusDate,
  timeZone,
  service,
  readOnly,
}: {
  initialDate: string;
  focusDate: boolean;
  timeZone: string;
  service: TrainingPort;
  readOnly: boolean;
}) {
  const [plan, setPlan] = useState<PlanSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [parameter, setParameter] = useState<
    TrainingParameterVersion | "new" | null
  >(null);
  const [workout, setWorkout] = useState<WorkoutRevision | "new" | null>(null);
  const inFlight = useRef(false);
  const mounted = useRef(false);

  useEffect(() => {
    let active = true;
    mounted.current = true;
    void service
      .getPlan()
      .then((snapshot) => {
        if (active) setPlan(snapshot);
      })
      .catch((failure: unknown) => {
        if (active) setError(readableError(failure));
      });
    return () => {
      active = false;
      mounted.current = false;
    };
  }, [service, attempt]);

  async function run(action: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (failure) {
      if (mounted.current) setError(readableError(failure));
    } finally {
      inFlight.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  function reloadPlan() {
    return run(async () => setPlan(await service.getPlan()));
  }

  if (!plan)
    return error ? (
      <Status
        title="Couldn’t load training plans"
        message={error}
        retry={() => {
          setError(null);
          setAttempt((count) => count + 1);
        }}
      />
    ) : (
      <Loading />
    );
  const parameters = latestById(plan.parameters, (item) => item.version);
  const workouts = latestById(plan.workouts, (item) => item.revision)
    .filter((item) => !focusDate || item.localDate === initialDate)
    .sort(
      (left, right) =>
        left.localDate.localeCompare(right.localDate) ||
        left.title.localeCompare(right.title),
    );

  const parameterPanel = (
    <Section>
      <Text variant="heading" accessibilityRole="header">
        Power targets
      </Text>
      <Text variant="small" muted>
        Reusable power values in watts for planning workouts. These are your
        settings, not measured session power.
      </Text>
      {parameters.length ? (
        parameters.map((item) => (
          <View key={item.id} style={sharedStyles.gap}>
            <Text>
              {item.name} · {item.valueWatts} W
            </Text>
            <Text muted variant="small">
              Version {item.version}
            </Text>
            {!readOnly && (
              <Button
                label={`Revise ${item.name}`}
                secondary
                disabled={busy}
                onPress={() => {
                  setParameter(item);
                  setWorkout(null);
                }}
              />
            )}
          </View>
        ))
      ) : (
        <Text muted>No power targets yet.</Text>
      )}
      {!readOnly && (
        <Button
          label="Add power target"
          secondary
          disabled={busy}
          onPress={() => {
            setParameter("new");
            setWorkout(null);
          }}
        />
      )}
      {parameter && (
        <Modal
          visible
          onRequestClose={() => {
            if (!inFlight.current) setParameter(null);
          }}
        >
          <Screen keyboard safeBottom>
            <ParameterForm
              key={
                parameter === "new"
                  ? "new"
                  : `${parameter.id}@${parameter.version}`
              }
              current={parameter === "new" ? null : parameter}
              busy={busy}
              onCancel={() => setParameter(null)}
              onSave={(name, valueWatts) =>
                void run(async () => {
                  if (parameter === "new")
                    await service.createParameter({ name, valueWatts });
                  else
                    await service.reviseParameter(
                      parameter.id,
                      parameter.version,
                      {
                        name,
                        valueWatts,
                      },
                    );
                  setParameter(null);
                  setPlan(await service.getPlan());
                })
              }
            />
            <FormError message={error} />
          </Screen>
        </Modal>
      )}
    </Section>
  );

  const workoutPanel = (
    <Section>
      <Text variant="heading" accessibilityRole="header">
        {focusDate ? `Workouts · ${initialDate}` : "Workouts"}
      </Text>
      {workouts.length ? (
        workouts.map((item) => (
          <View key={item.id} style={sharedStyles.gap}>
            <Divider />
            <Text>{cleanPlanTitle(item.title).title}</Text>
            <Text variant="small" muted>
              {item.localDate} ·{" "}
              {item.status === "completed" ? "Completed" : "Scheduled"} ·
              revision {item.revision}
            </Text>
            <Prescription blocks={item.prescription.blocks} />
            {!readOnly && item.status === "scheduled" && (
              <>
                <Button
                  label={`Revise ${item.title}`}
                  secondary
                  disabled={busy}
                  onPress={() => {
                    setWorkout(item);
                    setParameter(null);
                  }}
                />
                {item.localDate <= dateFieldToday(item.timeZone) && (
                  <Button
                    label={`Complete ${item.title}`}
                    secondary
                    disabled={busy}
                    onPress={() => {
                      function complete(offDay: boolean) {
                        void run(async () => {
                          await service.completeWorkout(item.id, item.revision, { offDay });
                          setWorkout(null);
                          setPlan(await service.getPlan());
                        });
                      }
                      Alert.alert(
                        "Complete this workout?",
                        "Mark it as an off day if you were sick, fatigued, or taking it easy. Your plan changes only if you approve a proposal.",
                        [
                          { text: "Cancel", style: "cancel" },
                          { text: "Complete off day", onPress: () => complete(true) },
                          { text: "Complete", onPress: () => complete(false) },
                        ],
                      );
                    }}
                  />
                )}
              </>
            )}
          </View>
        ))
      ) : (
        <Text muted>No planned workouts here.</Text>
      )}
      {!readOnly && workouts.some((item) => item.status === "completed") && (
        <Button label="Review adjustment proposals" secondary onPress={() => router.push("/rules")} />
      )}
      {!readOnly && (
        <Button
          label="Schedule a workout"
          secondary
          disabled={busy}
          onPress={() => {
            setWorkout("new");
            setParameter(null);
          }}
        />
      )}
      {workout && (
        <Modal
          visible
          onRequestClose={() => {
            if (!inFlight.current) setWorkout(null);
          }}
        >
          <Screen keyboard safeBottom>
            <WorkoutForm
              key={
                workout === "new" ? "new" : `${workout.id}@${workout.revision}`
              }
              current={workout === "new" ? null : workout}
              initialDate={initialDate}
              timeZone={timeZone}
              parameters={parameters}
              service={service}
              busy={busy}
              onCancel={() => setWorkout(null)}
              onSave={(preview) =>
                void run(async () => {
                  const saved = await service.saveWorkout(preview);
                  setWorkout(null);
                  if (focusDate && saved.localDate !== initialDate) {
                    router.setParams({ date: saved.localDate });
                    return;
                  }
                  setPlan(await service.getPlan());
                })
              }
            />
            <FormError message={error} />
          </Screen>
        </Modal>
      )}
    </Section>
  );

  return (
    <>
      {readOnly && <Tag>Read-only development examples</Tag>}
      {focusDate ? workoutPanel : parameterPanel}
      <Divider />
      {focusDate ? parameterPanel : workoutPanel}
      <FormError message={error} />
      {error && (
        <Button
          label="Reload training plans"
          secondary
          disabled={busy}
          onPress={() => void reloadPlan()}
        />
      )}
    </>
  );
}

function ParameterForm({
  current,
  busy,
  onCancel,
  onSave,
}: {
  current: TrainingParameterVersion | null;
  busy: boolean;
  onCancel: () => void;
  onSave: (name: string, watts: number) => void;
}) {
  const [name, setName] = useState(current?.name ?? "");
  const [watts, setWatts] = useState(current ? String(current.valueWatts) : "");
  return (
    <View style={sharedStyles.gap}>
      <Field label="Target name">
        <Input
          accessibilityLabel="Target name"
          value={name}
          onChangeText={setName}
          editable={!busy}
          maxLength={80}
        />
      </Field>
      <Field label="Power in watts">
        <Input
          accessibilityLabel="Power in watts"
          value={watts}
          keyboardType="decimal-pad"
          onChangeText={setWatts}
          editable={!busy}
        />
      </Field>
      <Button
        label={
          busy
            ? "Saving…"
            : current
              ? "Save new target version"
              : "Save power target"
        }
        disabled={busy || !name.trim() || !watts.trim()}
        onPress={() =>
          onSave(name.trim(), Number(watts.trim().replace(",", ".")))
        }
      />
      <Button
        label="Cancel power target edit"
        secondary
        disabled={busy}
        onPress={onCancel}
      />
    </View>
  );
}
