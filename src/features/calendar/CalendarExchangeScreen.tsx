import React, { useCallback, useRef, useState } from "react";
import { Alert, Linking } from "react-native";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { Button, Field, FormError, Header, Input, Loading, Screen, Section, Status, Text } from "../../design-system";
import type { CalendarExchangePort, CalendarExchangeView, CalendarImportPlan, CalendarImportPreview, CalendarItem, CalendarTime } from "../../contracts/calendarExchange";
import { useApp } from "../../presentation";
import { readableError } from "../../presentation/dateFields";
import { CalendarSessionEditor } from "./CalendarSessionEditor";
import { calendarMarkerText, type EditableCalendarSession } from "./calendarEditor";

export function CalendarExchangeScreen() {
  const { state, reload } = useApp();
  const params = useLocalSearchParams<{ date?: string; item?: string }>();
  return <Screen safeBottom keyboard>
    <Header title="Synchronize calendars" action={<Button secondary label="Back" onPress={() => router.canGoBack() ? router.back() : router.replace("/calendar")} />} />
    {state.status === "loading" ? <Loading /> : state.status === "error" ? <Status title="Couldn’t open the calendar" retry={reload} /> :
      state.runtime.synthetic || !state.runtime.calendarExchange ? <Status title="Calendar sync is unavailable" message="Use your personal journal to import and share a training plan." /> :
        <Workspace service={state.runtime.calendarExchange} initialDate={params.date} initialItem={params.item} />}
  </Screen>;
}

export function formatCalendarTime(time: CalendarTime): string {
  if (time.kind === "day") return `${time.date} · All day`;
  return `${new Date(time.start).toLocaleString(undefined, { timeZone: time.timeZone, dateStyle: "medium", timeStyle: "short" })} · ${time.timeZone}`;
}

function ImportPlanRow({ plan, busy, onSave, onRemove }: { plan: CalendarImportPlan; busy: boolean; onSave: (name: string, visible: boolean) => void; onRemove: () => void }) {
  const [name, setName] = useState(plan.name);
  return <Section>
    <Text variant="heading">{plan.name}</Text><Text muted>{plan.count} sessions · {plan.visible ? "Visible" : "Hidden from Calendar and export"}</Text>
    <Field label="Plan name"><Input value={name} maxLength={120} editable={!busy} onChangeText={setName} accessibilityLabel={`Name for ${plan.name}`} /></Field>
    <Button secondary label="Save plan name" disabled={busy || !name.trim() || name.trim() === plan.name} onPress={() => onSave(name, plan.visible)} />
    <Button secondary label={plan.visible ? "Hide plan" : "Show plan"} disabled={busy} onPress={() => onSave(plan.name, !plan.visible)} />
    <Button secondary label="Delete imported plan" disabled={busy} onPress={onRemove} />
  </Section>;
}

function Workspace({ service, initialDate, initialItem }: { service: CalendarExchangePort; initialDate?: string; initialItem?: string }) {
  const inFlight = useRef(false);
  const [view, setView] = useState<CalendarExchangeView | null>(null);
  const [preview, setPreview] = useState<CalendarImportPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [filename, setFilename] = useState("training-notes.ics");
  const [previewPage, setPreviewPage] = useState(0);
  const [sessionPage, setSessionPage] = useState(0);
  const [editor, setEditor] = useState<{ kind: "preview"; uid: string } | { kind: "saved"; item: CalendarItem; revision: number } | { kind: "new"; revision: number } | null>(null);
  const initialOpened = useRef(false);
  useFocusEffect(useCallback(() => {
    let active = true;
    void service.getState().then((value) => { if (active) {
      setView(value);
      if (!initialOpened.current) {
        initialOpened.current = true;
        const item = value.editableItems?.find(item => item.id === initialItem);
        if (item && item.source !== "plan") setEditor({ kind: "saved", item, revision: value.revision ?? 0 });
        else if (initialDate) setEditor({ kind: "new", revision: value.revision ?? 0 });
      }
    } })
      .catch((failure) => { if (active) setError(readableError(failure)); });
    return () => { active = false; };
  }, [service, initialDate, initialItem]));

  async function run(action: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await action();
      setView(await service.getState());
    } catch (failure) {
      setError(readableError(failure));
      try { setView(await service.getState()); } catch { /* Keep the original action error. */ }
    }
    finally { setBusy(false); inFlight.current = false; }
  }

  if (!view) return error ? <Status title="Couldn’t read the calendar settings" message={error} retry={() => void run(async () => undefined)} /> : <Loading />;
  const editable = (view.editableItems ?? view.items).filter(item => item.source !== "plan");
  const editingPreview = editor?.kind === "preview" ? preview?.entries.find(entry => entry.uid === editor.uid) : undefined;
  const editing = editor?.kind === "saved" ? editor.item : editor?.kind === "new" ? {
    title: "", time: { kind: "day" as const, date: initialDate ?? new Date().toLocaleDateString("en-CA") },
  } : editingPreview;
  const saveEditing = (value: EditableCalendarSession) => {
    if (!editor) return;
    if (editor.kind === "preview") { const uid = editor.uid; setPreview(current => current ? { ...current, entries: current.entries.map(entry => entry.uid === uid ? { uid, ...value } : entry) } : null); setEditor(null); return; }
    const id = editor.kind === "saved" ? editor.item.id : undefined;
    const revision = editor.revision;
    void run(async () => { await service.saveSession(value, revision, id); setEditor(null); setMessage("Calendar session saved."); });
  };
  if (editing && editor) return <>
    <Text muted>{editor.kind === "preview" ? "Editing the import preview. Nothing is saved until you add the plan." : "Editing a scheduled calendar session. Completed journal data is preserved."}</Text>
    <CalendarSessionEditor key={editor.kind === "preview" ? `preview-${editor.uid}` : editor.kind === "saved" ? `saved-${editor.item.id}` : "new"}
      value={editing} busy={busy} onCancel={() => setEditor(null)} onSave={saveEditing} />
    <FormError message={error} />
  </>;
  return <>
    <Section>
      <Text variant="heading">Google Calendar</Text>
      <Text muted>{view.connectedAccount ? `Connected as ${view.connectedAccount}` : "Use a dedicated Training Notes calendar for planned workout titles and times."}</Text>
      {!view.googleAvailable ? <Text muted>This build needs Google OAuth registration before you can connect. File exchange is available below.</Text> :
        !view.connectedAccount ? <>
          <Text variant="small" muted>First connection requires the app’s Google Cloud registration.</Text>
          <Button label="Connect Google Calendar" disabled={busy} onPress={() => void run(() => service.connectGoogle())} />
        </> : <>
          {view.sharing ? <>
            <Button label={busy ? "Working…" : "Sync now"} disabled={busy} onPress={() => void run(async () => { await service.sync(); setMessage("Google Calendar checked."); })} />
            <Button secondary label={view.sharingImports ? "Pause sharing imported schedules" : "Include imported schedules"}
              disabled={busy} onPress={() => {
                if (view.sharingImports) { void run(() => service.setSharingImports(false)); return; }
                Alert.alert("Share imported schedules?", "Future events from imported ICS and CSV files can contain private information. Enable this to share their titles and times with Google on the next sync.", [
                  { text: "Cancel", style: "cancel" }, { text: "Include imports", onPress: () => void run(() => service.setSharingImports(true)) },
                ]);
              }} />
            <Button secondary label="Pause sharing" disabled={busy} onPress={() => void run(() => service.setSharing(false))} />
          </> : <Button label="Enable calendar sharing" disabled={busy} onPress={() => Alert.alert("Share planned workouts?",
            "Sync now shares upcoming workout titles and times with the dedicated Google calendar. Journal notes, sensors and routes stay here.", [
              { text: "Cancel", style: "cancel" }, { text: "Enable", onPress: () => void run(() => service.setSharing(true)) },
            ])} />}
          <Button secondary label="Disconnect Google" disabled={busy} onPress={() => void run(() => service.disconnect())} />
        </>}
      <Button secondary label="Open Google OAuth setup" disabled={busy} onPress={() => void Linking.openURL("https://console.cloud.google.com/auth/clients").catch(failure => setError(readableError(failure)))} />
      <Text variant="small" muted>Android OAuth registration is a separate one-time setup in your own Google Cloud project. Opening setup does not register or authorize the app.</Text>
      {view.lastSyncedAt ? <Text variant="small" muted>Last checked {new Date(view.lastSyncedAt).toLocaleString()}</Text> : null}
    </Section>
    {view.reviews.map((review) => <Section key={review.id}>
      <Text variant="heading">{review.external ? "Review calendar change" : "Review Google deletion"}</Text>
      <Text>Training Notes · {review.local.title} · {formatCalendarTime(review.local.time)}</Text>
      <Text muted>{review.external ? `Google · ${review.external.title} · ${formatCalendarTime(review.external.time)}` : "This event was removed from Google."}</Text>
      <Button label={review.external ? "Use Training Notes version" : "Restore event in Google"} secondary disabled={busy || !view.sharing}
        onPress={() => void run(() => service.resolveReview(review, "local"))} />
      {review.reason !== "unavailable-date" ? <Button label={review.external ? "Use Google version" : "Keep event removed from Google"} secondary disabled={busy || !view.sharing}
        onPress={() => void run(() => service.resolveReview(review, "external"))} /> : <Text muted>Completed or past workout history is preserved.</Text>}
    </Section>)}
    <Section>
      <Text variant="heading">Import or export a training plan</Text>
      <Text muted>Preview an ICS or CSV file before adding it. Share an ICS copy with another calendar app.</Text>
      <Button secondary label="Choose ICS or CSV" disabled={busy} onPress={() => void run(async () => { setPreview(await service.previewImport()); setPreviewPage(0); setEditor(null); })} />
      {preview ? <Section>
        <Field label="Imported plan name"><Input accessibilityLabel="Imported plan name" value={preview.name} maxLength={120} editable={!busy} onChangeText={name => setPreview(current => current ? { ...current, name } : null)} /></Field>
        <Text>{preview.entries.length} {preview.entries.length === 1 ? "event" : "events"}</Text>
        {preview.notices?.map(notice => <Text key={notice} variant="small" muted>{notice}</Text>)}
        {preview.entries.slice(previewPage * 20, (previewPage + 1) * 20).map(entry => <Section key={entry.uid}>
          <Text variant="session">{entry.title}</Text><Text variant="small" muted>{formatCalendarTime(entry.time)}</Text>
          {entry.metadata ? <Text variant="small">{calendarMarkerText(entry.metadata)}</Text> : null}
          <Button secondary label={`Edit ${entry.title}`} disabled={busy} onPress={() => setEditor({ kind: "preview", uid: entry.uid })} />
          <Button secondary label="Exclude from import" disabled={busy} onPress={() => { setPreview(current => current ? { ...current, entries: current.entries.filter(item => item.uid !== entry.uid) } : null); setPreviewPage(0); setEditor(null); }} />
        </Section>)}
        {previewPage > 0 ? <Button secondary label="Previous preview events" disabled={busy} onPress={() => setPreviewPage(previewPage - 1)} /> : null}
        {(previewPage + 1) * 20 < preview.entries.length ? <Button secondary label="Next preview events" disabled={busy} onPress={() => setPreviewPage(previewPage + 1)} /> : null}
        <Button label="Add schedule to Calendar" disabled={busy || !preview.entries.length || !preview.name.trim() || editor?.kind === "preview"} onPress={() => void run(async () => {
          const result = await service.importFile(preview);
          setPreview(null);
          setMessage(`${result.imported} added · ${result.duplicates} already on this device`);
        })} />
        <Button secondary label="Cancel preview" onPress={() => { setPreview(null); setEditor(null); }} disabled={busy} />
      </Section> : null}
      <Field label="Export filename"><Input value={filename} onChangeText={setFilename} editable={!busy} accessibilityLabel="Export filename" maxLength={84} /></Field>
      <Button secondary label="Share ICS file" disabled={busy || !view.items.length} onPress={() => void run(() => service.shareIcs(filename))} />
      <Text variant="small" muted>A static copy of visible sessions. This is not a live calendar subscription.</Text>
    </Section>
    <Section><Text variant="heading">Imported plans</Text>
      <Text muted>Hide a plan without deleting it. Hiding changes only the local view and export; Google sharing is controlled separately above.</Text>
      {!view.importPlans?.length ? <Text muted>No imported plans yet.</Text> : null}
      {view.importPlans?.map(plan => <ImportPlanRow key={`${plan.id}:${plan.name}`} plan={plan} busy={busy}
        onSave={(name, visible) => void run(() => service.updateImportPlan(plan.id, name, visible, view.revision ?? 0))}
        onRemove={() => Alert.alert(`Delete ${plan.name}?`, "Its local sessions will be removed. Google copies can be deleted on the next explicit sync only when their original version still matches. Edited copies are preserved.", [
          { text: "Cancel", style: "cancel" }, { text: "Delete plan", style: "destructive", onPress: () => void run(() => service.removeImportBatch(plan.id)) },
        ])} />)}
    </Section>
    <Section><Text variant="heading">Calendar sessions</Text>
      <Button label="Add custom calendar session" disabled={busy} onPress={() => setEditor({ kind: "new", revision: view.revision ?? 0 })} />
      <Text muted>These are scheduled sessions. Completed journal records and structured training prescriptions remain in their own editors.</Text>
      {editable.slice(sessionPage * 20, (sessionPage + 1) * 20).map(item => <Section key={item.id}>
        <Text variant="session">{item.title}</Text><Text variant="small" muted>{formatCalendarTime(item.time)} · {item.source === "custom" ? "Custom session" : "Imported plan"}</Text>
        {item.metadata ? <Text variant="small">{calendarMarkerText(item.metadata)}</Text> : null}
        <Button secondary label={`Edit ${item.title}`} disabled={busy} onPress={() => setEditor({ kind: "saved", item, revision: view.revision ?? 0 })} />
        <Button secondary label={`Delete ${item.title}`} disabled={busy} onPress={() => Alert.alert("Delete calendar session?", "This removes the scheduled calendar entry, preserving completed workout history. Unchanged shared copies can be removed on the next sync.", [
          { text: "Cancel", style: "cancel" }, { text: "Delete session", style: "destructive", onPress: () => void run(async () => { await service.deleteSession(item.id, view.revision ?? 0); setEditor(null); }) },
        ])} />
      </Section>)}
      {sessionPage > 0 ? <Button secondary label="Previous calendar sessions" disabled={busy} onPress={() => setSessionPage(sessionPage - 1)} /> : null}
      {(sessionPage + 1) * 20 < editable.length ? <Button secondary label="Next calendar sessions" disabled={busy} onPress={() => setSessionPage(sessionPage + 1)} /> : null}
    </Section>
    {message ? <Text accessibilityLiveRegion="polite">{message}</Text> : null}
    <FormError message={error} />
  </>;
}
