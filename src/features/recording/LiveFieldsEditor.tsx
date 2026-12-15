import React, { useEffect, useRef, useState } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { Check, Square } from 'lucide-react-native';
import type { SessionField, SessionStudioPort } from '../../contracts/sessionStudio';
import { Button, Divider, FormError, Header, Screen, Section, Text, tokens, useTheme } from '../../design-system';
import { readableError } from '../../presentation/dateFields';
export const liveFieldLabels: Record<SessionField, string> = { elapsed: 'Elapsed time', distance: 'Distance', pace: 'Average pace', laps: 'Laps', power: 'Power', heartRate: 'Heart rate', cadence: 'Cadence', speed: 'Speed' };
const fieldOptions = Object.keys(liveFieldLabels) as SessionField[];
export function LiveFieldsEditor({ service, fields, onSaved, onClose }: { service: SessionStudioPort; fields: readonly SessionField[]; onSaved: (fields: readonly SessionField[]) => void; onClose: () => void }) {
  const [draft, setDraft] = useState<readonly SessionField[]>(fields); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false); const mounted = useRef(false); const theme = useTheme();
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  async function save() {
    if (inFlight.current) return; inFlight.current = true; setBusy(true); setError(null);
    try { await service.setFields('live', draft); if (mounted.current) { onSaved(draft); onClose(); } }
    catch (failure) { if (mounted.current) setError(readableError(failure)); }
    finally { inFlight.current = false; if (mounted.current) setBusy(false); }
  }
  function move(index: number, delta: number) { setDraft(current => { const next = [...current]; const other = index + delta; if (other < 0 || other >= next.length) return current; [next[index], next[other]] = [next[other]!, next[index]!]; return next; }); }
  return <Modal visible onRequestClose={() => { if (!busy) onClose(); }}><Screen safeBottom>
    <Header title="Choose live fields" />
    <Text muted>These choices change the live screen only. Review fields are saved separately. Original measurements and recording controls stay unchanged.</Text>
    <Section>{fieldOptions.map(field => <Pressable key={field} accessibilityRole="checkbox" accessibilityLabel={liveFieldLabels[field]} accessibilityState={{ checked: draft.includes(field), disabled: busy }} disabled={busy} onPress={() => setDraft(current => current.includes(field) ? current.filter(item => item !== field) : [...current, field])} style={[styles.choice, { borderColor: theme.border }]}>
      {draft.includes(field) ? <Check accessible={false} size={tokens.layout.icon} color={theme.forest} strokeWidth={tokens.layout.stroke} /> : <Square accessible={false} size={tokens.layout.icon} color={theme.secondaryText} strokeWidth={tokens.layout.stroke} />}<Text>{liveFieldLabels[field]}</Text>
    </Pressable>)}</Section>
    <Divider /><Text variant="heading">Display order</Text>
    {draft.map((field, index) => <Section key={field}><Text>{index + 1}. {liveFieldLabels[field]}</Text><View style={styles.order}><Button label={`Move ${liveFieldLabels[field]} up`} secondary disabled={busy || index === 0} onPress={() => move(index, -1)} /><Button label={`Move ${liveFieldLabels[field]} down`} secondary disabled={busy || index === draft.length - 1} onPress={() => move(index, 1)} /></View></Section>)}
    {!draft.length ? <Text>Choose at least one field.</Text> : null}<FormError message={error} />
    <Button label={busy ? 'Saving…' : 'Save live fields'} disabled={busy || !draft.length} onPress={() => void save()} />
    <Button label="Cancel" secondary disabled={busy} onPress={onClose} />
  </Screen></Modal>;
}
const styles = StyleSheet.create({ choice: { flexDirection: 'row', alignItems: 'center', gap: tokens.space.md, paddingVertical: tokens.space.md, minHeight: tokens.layout.target, borderBottomWidth: tokens.layout.border }, order: { gap: tokens.space.sm } });
