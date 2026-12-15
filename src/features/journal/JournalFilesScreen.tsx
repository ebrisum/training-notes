import React, { useCallback, useRef, useState } from "react";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import type { JournalCommandPort, JournalEntry } from "../../contracts";
import type { JournalFilesPort } from "../../contracts/sessionData";
import { Button, Field, FormError, Header, Input, Loading, Screen, Section, Status, Text } from "../../design-system";
import { useApp } from "../../presentation";
import { readableError } from "../../presentation/dateFields";

type FileKind = Parameters<JournalFilesPort["preview"]>[1];
const fileLabels: Record<FileKind, string> = { record: "Journal record (JSON)", route: "Original route (GPX)", sensors: "Bluetooth packets (JSON)" };

export function JournalFilesScreen() {
  const { id, view } = useLocalSearchParams<{ id?: string; view?: string }>();
  const { state, reload, refresh } = useApp();
  const archived = view === "removed";
  return <Screen safeBottom keyboard>
    <Header title={archived ? "Removed entries" : "Raw files & data"} action={<Button secondary label="Back" onPress={() => router.canGoBack() ? router.back() : router.replace("/library")} />} />
    {state.status === "loading" ? <Loading /> : state.status !== "ready" ? <Status title="Couldn’t open your journal" retry={reload} /> :
      state.runtime.synthetic ? <Status title="Open your personal journal to export data" /> : archived
        ? <RemovedEntries commands={state.runtime.commands} reloadJournal={refresh} />
        : state.runtime.journalFiles ? <Files entries={id ? state.entries.filter((item) => item.id === id) : state.entries} service={state.runtime.journalFiles} />
          : <Status title="Raw files are unavailable" />}
  </Screen>;
}

function RemovedEntries({ commands, reloadJournal }: { commands: JournalCommandPort; reloadJournal: () => Promise<void> }) {
  const [entries, setEntries] = useState<readonly JournalEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  useFocusEffect(useCallback(() => {
    let active = true;
    void (commands.listArchived?.() ?? Promise.resolve([])).then((value) => { if (active) setEntries(value); }).catch((failure) => {
      if (active) { setEntries([]); setError(readableError(failure)); }
    });
    return () => { active = false; };
  }, [commands]));
  async function restore(entry: JournalEntry) {
    if (inFlight.current || !commands.setArchived) return;
    inFlight.current = true; setBusy(true); setError(null);
    try {
      await commands.setArchived(entry.id, entry.revision, false);
      setEntries(await commands.listArchived?.() ?? []);
      await reloadJournal();
    } catch (failure) { setError(readableError(failure)); }
    finally { inFlight.current = false; setBusy(false); }
  }
  return <>
    <Text muted>Removed entries are excluded from the Journal, Calendar and metrics. Their original local files are kept for recovery.</Text>
    {entries === null ? <Loading /> : !entries.length ? <Status title="No removed entries" /> : entries.map((entry) => <Section key={entry.id}>
      <Text>{entry.title} · {entry.localDate}</Text><Button secondary disabled={busy} label={`Restore ${entry.title}`} onPress={() => void restore(entry)} />
    </Section>)}
    <FormError message={error} />
  </>;
}

function Files({ entries, service }: { entries: readonly JournalEntry[]; service: JournalFilesPort }) {
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(25);
  const [preview, setPreview] = useState<{ kind: FileKind; id: string; content: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const matching = entries.filter((entry) => `${entry.title} ${entry.localDate}`.toLowerCase().includes(query.trim().toLowerCase()));
  async function open(entry: JournalEntry, kind: FileKind, share: boolean) {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setError(null);
    try {
      if (share) await service.share(entry.id, kind);
      else setPreview({ id: entry.id, kind, content: await service.preview(entry.id, kind) });
    } catch (failure) { setError(readableError(failure)); }
    finally { inFlight.current = false; setBusy(false); }
  }
  return <>
    <Text muted>Open a record to inspect its local data. The share sheet lets you choose a destination for each file.</Text>
    {entries.length > 1 ? <Field label="Find a session or note"><Input value={query} onChangeText={(value) => { setQuery(value); setLimit(25); setPreview(null); }} /></Field> : null}
    {!matching.length ? <Status title="No matching files" /> : matching.slice(0, limit).map((entry) => {
      const kinds: FileKind[] = ["record"];
      if (entry.schemaVersion !== 1 && entry.source.originalGpx) kinds.push("route");
      if (entry.schemaVersion === 3 && entry.telemetry) kinds.push("sensors");
      return <Section key={entry.id}>
        <Text variant="heading">{entry.title}</Text><Text variant="small" muted>{entry.localDate}</Text>
        {kinds.map((kind) => <Section key={kind}>
          <Button secondary disabled={busy} label={`Preview ${fileLabels[kind]}`} onPress={() => void open(entry, kind, false)} />
          <Button secondary disabled={busy} label={`Share ${fileLabels[kind]}`} onPress={() => void open(entry, kind, true)} />
          {preview?.id === entry.id && preview.kind === kind ? <><Text selectable variant="small">{preview.content}</Text><Button secondary label="Close preview" onPress={() => setPreview(null)} /></> : null}
        </Section>)}
      </Section>;
    })}
    {matching.length > limit ? <Button secondary label="Show more entries" onPress={() => setLimit((value) => value + 25)} /> : null}
    <FormError message={error} />
  </>;
}
