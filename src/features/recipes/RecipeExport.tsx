import React, { useState } from "react";
import type { AutomationPort, AutomationRule } from "../../contracts/automation";
import type { MetricPort } from "../../contracts/metrics";
import type { RecipeFilePort, RecipePort, RecipePreview } from "../../contracts/recipeInstallation";
import { Button, ChoiceGroup, Field, FormError, Input, Section, Text } from "../../design-system";
import { RecipeSummary, thresholdOperator } from "./RecipeFields";
import { useRecipeAction } from "./useRecipeAction";

type Inclusion = "omit" | "optional" | "required";
type WorkoutFields = { label: string; duration: string; minimum: string; maximum: string };

export function RecipeExport({ service, automation, metrics, files }: {
  service: RecipePort;
  automation: AutomationPort;
  metrics: MetricPort;
  files: RecipeFilePort;
}) {
  const [rules, setRules] = useState<readonly AutomationRule[] | null>(null);
  const [selections, setSelections] = useState<Readonly<Record<string, Inclusion>>>({});
  const [labelChoice, setLabelChoice] = useState<"generic" | "keep">("generic");
  const [title, setTitle] = useState("");
  const [workoutChoice, setWorkoutChoice] = useState<"omit" | "include">("omit");
  const [workout, setWorkout] = useState<WorkoutFields>({ label: "", duration: "", minimum: "", maximum: "" });
  const [draft, setDraft] = useState<{ text: string; preview: RecipePreview } | null>(null);
  const { busy, error, run } = useRecipeAction();
  const preserve = labelChoice === "keep";
  const includeWorkout = workoutChoice === "include";
  const missingWorkoutDetails = includeWorkout && (
    !workout.duration.trim() || !workout.minimum.trim() || !workout.maximum.trim() || (preserve && !workout.label.trim())
  );

  function openExport() {
    return run(async () => {
      const [state, catalog] = await Promise.all([automation.getState(), metrics.list()]);
      const current = new Map<string, AutomationRule>();
      for (const rule of state.rules) {
        if ((current.get(rule.id)?.version ?? 0) < rule.version) current.set(rule.id, rule);
      }
      setSelections({});
      setLabelChoice("generic");
      setTitle("");
      setWorkoutChoice("omit");
      setWorkout({ label: "", duration: "", minimum: "", maximum: "" });
      setRules([...current.values()].filter(({ threshold }) => catalog.definitions.some(({ ref }) =>
        ref.id === threshold.ref.id && ref.version === threshold.ref.version,
      )));
    });
  }

  function makeDraft() {
    return run(async () => {
      const included = Object.entries(selections)
        .filter(([, choice]) => choice !== "omit")
        .map(([id, choice]) => ({ id, required: choice === "required" }));
      const workoutTemplate = includeWorkout ? {
        label: preserve ? workout.label.trim() : "Workout template",
        durationMinutes: Number(workout.duration),
        minWatts: Number(workout.minimum.replace(",", ".")),
        maxWatts: Number(workout.maximum.replace(",", ".")),
      } : undefined;
      const text = await service.exportDashboard(preserve ? title.trim() : "Training recipe", preserve, included, workoutTemplate);
      setDraft({ text, preview: await service.preview(text) });
    });
  }

  function setWorkoutField(field: keyof WorkoutFields, value: string) {
    setWorkout((current) => ({ ...current, [field]: value }));
  }

  return (
    <Section>
      <Text accessibilityRole="header" variant="heading">Export a recipe</Text>
      {draft ? (
        <>
          <RecipeSummary recipe={draft.preview.recipe} />
          <Text muted>Sharing gives the recipient the settings shown here, including any labels and adjustment thresholds you kept.</Text>
          <Button label="Share reviewed JSON file" disabled={busy} onPress={() => void run(() => files.share(draft.text))} />
          <Button label="Edit export settings" secondary disabled={busy} onPress={() => setDraft(null)} />
        </>
      ) : rules ? (
        <>
          <ChoiceGroup label="Recipe labels" value={labelChoice} disabled={busy} options={[
            { value: "generic", label: "Use generic labels" }, { value: "keep", label: "Keep reviewed labels" },
          ]} onChange={setLabelChoice} />
          {preserve ? (
            <Field label="Recipe title">
              <Input accessibilityLabel="Recipe title" value={title} onChangeText={setTitle} maxLength={100} editable={!busy} />
            </Field>
          ) : null}
          {rules.length ? <Text muted>Choose which rule thresholds to include in the recipe.</Text> : null}
          {rules.map((rule, index) => (
            <ChoiceGroup key={rule.id} label={`Rule ${index + 1} · ${thresholdOperator[rule.threshold.operator]} ${rule.threshold.threshold} ${rule.threshold.unit} · change ${rule.deltaWatts} W`} value={selections[rule.id] ?? "omit"} disabled={busy} options={[
              { value: "omit", label: "Omit" }, { value: "optional", label: "Optional" }, { value: "required", label: "Methodology-required" },
            ]} onChange={(choice) => setSelections((current) => ({ ...current, [rule.id]: choice }))} />
          ))}
          <ChoiceGroup label="Workout template" value={workoutChoice} disabled={busy} options={[
            { value: "omit", label: "Omit" }, { value: "include", label: "Include a template" },
          ]} onChange={setWorkoutChoice} />
          {includeWorkout ? (
            <>
              <Text muted>Set a cycling duration and the permitted range for a mapped local power target.</Text>
              {preserve ? (
                <Field label="Workout template label">
                  <Input accessibilityLabel="Workout template label" value={workout.label} onChangeText={(text) => setWorkoutField("label", text)} maxLength={100} editable={!busy} />
                </Field>
              ) : null}
              <Field label="Duration (min)">
                <Input accessibilityLabel="Duration (min)" value={workout.duration} onChangeText={(text) => setWorkoutField("duration", text)} keyboardType="number-pad" maxLength={4} editable={!busy} />
              </Field>
              <Field label="Minimum target (W)">
                <Input accessibilityLabel="Minimum target (W)" value={workout.minimum} onChangeText={(text) => setWorkoutField("minimum", text)} keyboardType="decimal-pad" maxLength={10} editable={!busy} />
              </Field>
              <Field label="Maximum target (W)">
                <Input accessibilityLabel="Maximum target (W)" value={workout.maximum} onChangeText={(text) => setWorkoutField("maximum", text)} keyboardType="decimal-pad" maxLength={10} editable={!busy} />
              </Field>
            </>
          ) : null}
          <Button label="Review export" disabled={busy || (preserve && !title.trim()) || missingWorkoutDetails} onPress={() => void makeDraft()} />
          <Button label="Cancel export" secondary disabled={busy} onPress={() => setRules(null)} />
        </>
      ) : (
        <>
          <Text muted>Share the widgets on your saved personal dashboard. You can include rule and workout templates.</Text>
          <Button label="Prepare dashboard export" secondary disabled={busy} onPress={() => void openExport()} />
        </>
      )}
      <FormError message={error} />
    </Section>
  );
}
