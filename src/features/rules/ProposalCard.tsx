import React, { useEffect, useRef, useState } from 'react';
import { Alert } from 'react-native';
import type { AutomationOverridePreview, AutomationPort, AutomationProposal, AutomationRollbackPreview, AutomationSnapshot } from '../../contracts/automation';
import { workoutEvidenceMetrics } from '../../contracts/automation';
import type { MetricDefinition } from '../../contracts/metrics';
import { Button, Divider, Field, FormError, Input, Section, Text } from '../../design-system';
import { ProposalChange } from './ProposalChange';
import { proposalAlternatives, proposalStatusLabel } from './proposalView';

type Command = (operationId: string) => Promise<unknown>;
export function ProposalCard({ proposal, snapshot, definitions, service, readOnly, busy, run: execute, replayable, refresh, onEditRule }: {
  proposal: AutomationProposal;
  snapshot: AutomationSnapshot;
  definitions: readonly MetricDefinition[];
  service: AutomationPort;
  readOnly: boolean;
  busy: boolean;
  run: (action: () => Promise<void>, onFailure?: (message: string) => void) => Promise<void>;
  replayable: (key: string, command: Command) => Promise<void>;
  refresh: () => Promise<void>;
  onEditRule: () => void;
}) {
  const [overriding, setOverriding] = useState(false);
  const [watts, setWatts] = useState('');
  const [override, setOverride] = useState<AutomationOverridePreview | null>(null);
  const [rollback, setRollback] = useState<AutomationRollbackPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const prompt = useRef(false);
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const evidence = snapshot.evaluations.find(item => item.proposalId === proposal.id)?.decision;
  const applied = snapshot.audit.slice().reverse().find(item => item.proposalId === proposal.id && item.action === 'overridden')?.change;
  const restored = snapshot.audit.slice().reverse().find(item => item.proposalId === proposal.id && item.action === 'rolled-back')?.change;
  const directEvidence = evidence ? workoutEvidenceMetrics.find(item => item.id === evidence.rule.ref.id) : undefined;
  const ruleLabel = (id: string, version: number) => (version === 1 ? workoutEvidenceMetrics.find(item => item.id === id)?.label : undefined) ?? definitions.find(item => item.ref.id === id && item.ref.version === version)?.label ?? id;
  const alternatives = proposalAlternatives(snapshot, proposal);
  const competing = snapshot.evaluations.filter(item => item.competingProposalId === proposal.id);
  async function run(action: () => Promise<void>) {
    if (!mounted.current) return;
    setError(null);
    await execute(action, message => { if (mounted.current) setError(message); });
  }
  function accept() {
    if (busy || prompt.current) return;
    prompt.current = true;
    Alert.alert('Accept this proposal?', `Set the default target to ${proposal.change.parameter.afterWatts} W and update the future workout blocks shown in this review.`, [
      { text: 'Cancel', style: 'cancel', onPress: () => { prompt.current = false; } },
      { text: 'Accept change', onPress: () => { prompt.current = false; void run(async () => {
        await replayable(`approve:${proposal.id}`, id => service.approve(proposal.id, snapshot.revision, id));
        await refresh();
      }); } },
    ], { cancelable: true, onDismiss: () => { prompt.current = false; } });
  }
  return <Section>
    <Divider />
    <Text accessibilityRole="header" variant="heading">{proposalStatusLabel(proposal.status)}</Text>
    <Text variant="small" muted>Rule {proposal.rule.id} · version {proposal.rule.version}</Text>
    <Text variant="small" muted>{proposal.status === 'declined' ? 'Original suggestion · not applied' : 'Original suggestion'}</Text>
    <ProposalChange change={proposal.change} />
    {evidence?.status === 'match' ? <Text variant="small" muted>
      {ruleLabel(evidence.rule.ref.id, evidence.rule.ref.version)} v{evidence.rule.ref.version} · {evidence.value} {evidence.rule.unit} · {directEvidence ? 'Completed session' : `${evidence.eligibleSampleCount} eligible sessions · ${evidence.rule.context.fromLocalDate} to ${evidence.rule.context.toLocalDateExclusive} (exclusive)`}
    </Text> : null}
    {alternatives.length ? <Section><Text variant="small">Other alternatives for the same event and target/workouts:</Text>{alternatives.map(other => <Text key={other.id} variant="small" muted>Rule {other.rule.id} v{other.rule.version} · {other.change.parameter.afterWatts} W · awaiting your choice</Text>)}<Text variant="small" muted>Review each alternative. Accepting one does not apply the others.</Text></Section> : null}
    {competing.map(item => <Text key={`${item.eventId}:${item.rule.id}@${item.rule.version}`} variant="small" muted>Competing rule {item.rule.id} v{item.rule.version} did not create an additional change.</Text>)}
    {proposal.status === 'overridden' && applied ? <Section><Text variant="heading">Your applied override</Text><ProposalChange change={applied} /></Section> : null}
    {proposal.status === 'rolled-back' && restored ? <Section><Text variant="heading">Applied rollback</Text><ProposalChange change={restored} /></Section> : null}
    {!readOnly && proposal.status === 'pending' ? <>
      <Button label={`Accept ${proposal.change.parameter.afterWatts} W proposal`} disabled={busy} onPress={accept} />
      <Button label="Keep current target" secondary disabled={busy} onPress={() => void run(async () => {
        await replayable(`keep:${proposal.id}`, id => service.keep(proposal.id, snapshot.revision, id));
        await refresh();
      })} />
      <Button label={overriding ? 'Cancel override' : 'Override with my target'} secondary disabled={busy} onPress={() => { setOverriding(value => !value); setOverride(null); }} />
      {overriding ? <Section>
        <Field label="Your target (W)" hint="Enter absolute watts, not an increment.">
          <Input accessibilityLabel="Your override target in watts" keyboardType="decimal-pad" value={watts} editable={!busy} onChangeText={value => { setWatts(value); setOverride(null); }} />
        </Field>
        <Button label="Preview my override" secondary disabled={busy || !watts.trim()} onPress={() => void run(async () => {
          setOverride(await service.previewOverride(proposal.id, snapshot.revision, Number(watts.trim().replace(',', '.'))));
        })} />
        {override ? <Section>
          <Text variant="heading">Review your override</Text><ProposalChange change={override.change} />
          <Text variant="small" muted>Confirming applies only the future changes shown and records your choice in the history.</Text>
          <Button label={`Confirm override to ${override.change.parameter.afterWatts} W`} disabled={busy} onPress={() => void run(async () => {
            await replayable(`override:${proposal.id}:${override.expectedRevision}:${override.change.parameter.afterWatts}`, id => service.override(override, id));
            setOverride(null); setOverriding(false); await refresh();
          })} />
        </Section> : null}
      </Section> : null}
    </> : null}
    {!readOnly && (proposal.status === 'approved' || proposal.status === 'overridden') ? <Button label="Preview rollback" secondary disabled={busy} onPress={() => void run(async () => setRollback(await service.previewRollback(proposal.id)))} /> : null}
    {!readOnly ? <Button label="Edit rule" secondary disabled={busy} onPress={onEditRule} /> : null}
    {!readOnly && rollback ? <Section>
      <Text variant="heading">Review rollback</Text><ProposalChange change={rollback.change} />
      <Button label="Confirm rollback" disabled={busy} onPress={() => void run(async () => {
        await replayable(`rollback:${proposal.id}:${rollback.expectedRevision}`, id => service.rollback(rollback, id));
        setRollback(null); await refresh();
      })} />
      <Button label="Cancel rollback" secondary disabled={busy} onPress={() => setRollback(null)} />
    </Section> : null}
    <FormError message={error} />
  </Section>;
}
