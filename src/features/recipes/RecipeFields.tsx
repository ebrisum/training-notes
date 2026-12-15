import React from "react";
import { View } from "react-native";
import type { RecipePackage, RecipeParameterSlot } from "../../contracts/recipe";
import type { TrainingParameterVersion } from "../../contracts/training";
import type { ThresholdOperator } from "../../contracts/thresholdRule";
import { ChoiceGroup, Field, Input, Text, sharedStyles } from "../../design-system";
import { dashboardModules } from "../../domain/dashboard";

export const thresholdOperator: Record<ThresholdOperator, string> = {
  lt: "below", lte: "at or below", gt: "above", gte: "at or above",
};

export function RecipeSummary({ recipe }: { recipe: RecipePackage }) {
  return (
    <View style={sharedStyles.gap}>
      <Text accessibilityRole="header" variant="heading">{recipe.title}</Text>
      <Text variant="small" muted>Version {recipe.version}</Text>
      {recipe.author ? <Text variant="small">Author {recipe.author}</Text> : null}
      {recipe.license ? <Text variant="small">License {recipe.license}</Text> : null}
      <Text>{recipe.placements.length} dashboard widgets</Text>
      {recipe.placements.map((placement) => {
        const module = dashboardModules.find(({ id, version }) => id === placement.moduleId && version === placement.moduleVersion);
        const binding = recipe.bindings?.find(({ moduleId, moduleVersion }) => moduleId === placement.moduleId && moduleVersion === placement.moduleVersion);
        const metricRef = binding?.metricRef ?? module?.metricRef;
        const metric = recipe.definitions.find(({ ref }) => ref.id === metricRef?.id && ref.version === metricRef.version);
        return (
          <Text key={placement.id} variant="small" muted>
            {metric?.label ?? module?.label} · {placement.size} · column {placement.x + 1}, row {placement.y + 1}
          </Text>
        );
      })}
      {recipe.definitions.map(({ ref, label, unit }) => (
        <Text key={`${ref.id}@${ref.version}`} variant="small" muted>
          {label} · {unit} · version {ref.version}
        </Text>
      ))}
      {recipe.rules.map((rule) => (
        <View key={rule.id} style={sharedStyles.gap}>
          <Text>{rule.label} · {rule.required ? "Methodology-required" : "Optional"} · Inactive</Text>
          <Text variant="small" muted>
            Threshold {thresholdOperator[rule.operator]} {rule.threshold} {rule.unit} · at least {rule.minRows} contributing sessions · change {rule.deltaWatts} W
          </Text>
        </View>
      ))}
      {recipe.workouts?.map((workout) => (
        <Text key={workout.id}>{workout.label} · {workout.durationMinutes} min · workout template</Text>
      ))}
      {recipe.slots.map(({ id, label, minWatts, maxWatts }) => (
        <Text key={id} variant="small" muted>{label} · {minWatts}–{maxWatts} W target range</Text>
      ))}
    </View>
  );
}

export function ParameterChoice({ slot, parameters, selected, onChange, disabled }: {
  slot: RecipeParameterSlot;
  parameters: readonly TrainingParameterVersion[];
  selected: string;
  onChange: (id: string) => void;
  disabled: boolean;
}) {
  const compatible = parameters.filter(({ valueWatts }) => valueWatts >= slot.minWatts && valueWatts <= slot.maxWatts);
  return compatible.length ? (
    <ChoiceGroup
      label={`${slot.label} · ${slot.minWatts}–${slot.maxWatts} W`}
      value={selected}
      onChange={onChange}
      disabled={disabled}
      options={[
        { value: "", label: "Unmapped" },
        ...compatible.map(({ id, name, valueWatts, version }) => ({ value: id, label: `${name} · ${valueWatts} W · v${version}` })),
      ]}
    />
  ) : (
    <Text variant="small" muted>{slot.label} · no local target in the {slot.minWatts}–{slot.maxWatts} W range</Text>
  );
}

export function RecipeDateField({ label, value, disabled, onChange }: {
  label: string;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <Field label={label} hint="YYYY-MM-DD">
      <Input accessibilityLabel={label} value={value} onChangeText={onChange} autoCorrect={false} autoCapitalize="none" editable={!disabled} maxLength={10} />
    </Field>
  );
}
