import React, { useState } from "react";
import { Button, ChoiceGroup, Field, FormError, Input, Section, Text } from "../../design-system";
import { readableError } from "../../presentation/dateFields";
import { calendarSessionForm, parseCalendarSessionForm, type CalendarSessionForm, type EditableCalendarSession } from "./calendarEditor";

export function CalendarSessionEditor({ value, busy, onSave, onCancel }: { value: EditableCalendarSession; busy: boolean;
  onSave: (value: EditableCalendarSession) => void; onCancel: () => void }) {
  const [form, setForm] = useState(() => calendarSessionForm(value, Intl.DateTimeFormat().resolvedOptions().timeZone));
  const [error, setError] = useState<string | null>(null);
  const [markers, setMarkers] = useState(!!value.metadata);
  const field = (key: keyof CalendarSessionForm, label: string, hint?: string) => <Field label={label} hint={hint}>
    <Input value={String(form[key])} editable={!busy} onChangeText={text => setForm(current => ({ ...current, [key]: text }))} accessibilityLabel={label} />
  </Field>;
  return <Section>
    <Text variant="heading">Session details</Text>
    {field("title", "Title")}
    <ChoiceGroup label="Schedule" value={form.timed ? "timed" : "day"} options={[{ value: "day", label: "All day" }, { value: "timed", label: "Start & end" }]}
      disabled={busy} onChange={value => setForm(current => ({ ...current, timed: value === "timed" }))} />
    {form.timed ? <>{field("start", "Start date & time", "YYYY-MM-DD HH:mm in the selected timezone, or an ISO time with Z/offset")}
      {field("end", "End date & time")}{field("timeZone", "Timezone", "IANA name, for example Europe/Amsterdam. Ambiguous daylight-saving times need an explicit offset.")}</> : field("date", "Date", "YYYY-MM-DD")}
    {field("labels", "Labels", "Separate labels with commas, for example race, recovery, goal")}
    {field("goal", "Goal / focus", "Your marker, not an automated recommendation")}
    <Button secondary label={markers ? "Hide workout markers" : "Add workout markers"} disabled={busy} onPress={() => setMarkers(!markers)} />
    {markers ? <>
      <ChoiceGroup label="Sport" value={form.sport} disabled={busy} onChange={sport => setForm(current => ({ ...current, sport }))}
        options={[{ value: "", label: "Unspecified" }, { value: "run", label: "Run" }, { value: "bike", label: "Bike" }, { value: "swim", label: "Swim" }, { value: "strength", label: "Strength" }, { value: "other", label: "Other" }]} />
      <ChoiceGroup label="Effort" value={form.effort} disabled={busy} onChange={effort => setForm(current => ({ ...current, effort }))}
        options={[{ value: "", label: "Unspecified" }, { value: "easy", label: "Easy" }, { value: "z2", label: "Z2" }, { value: "z3", label: "Z3" }, { value: "any", label: "Any" }]} />
      {field("minutes", "Planned duration (minutes)")}{field("kilometers", "Planned distance (km)")}
      {field("pace", "Target pace (seconds/km or m:ss/km)")}{field("heartRate", "Target heart rate (bpm)")}{field("power", "Target power (W)")}
      <Text variant="small" muted>Blank markers stay unknown. These do not change a saved training prescription or completed measurements.</Text>
    </> : null}
    <FormError message={error} />
    <Button label="Save session details" disabled={busy} onPress={() => { try { const result = parseCalendarSessionForm(form); setError(null); onSave(result); } catch (failure) { setError(readableError(failure)); } }} />
    <Button label="Cancel editing" secondary disabled={busy} onPress={onCancel} />
  </Section>;
}
