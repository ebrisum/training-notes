import type { AutomationEvaluation, AutomationProposal, AutomationSnapshot } from '../../contracts/automation';

/** Groups review choices only; eligibility and conflict decisions remain in the service. */
export function proposalAlternatives(snapshot: AutomationSnapshot, proposal: AutomationProposal): readonly AutomationProposal[] {
  if (proposal.status !== 'pending') return [];
  return snapshot.proposals.filter(other => other.id !== proposal.id && other.status === 'pending' && other.eventId === proposal.eventId && (
    other.change.parameter.id === proposal.change.parameter.id || other.change.workouts.some(workout => proposal.change.workouts.some(item => item.id === workout.id))
  ));
}
export function proposalStatusLabel(status: AutomationProposal['status']): string {
  const labels: Record<AutomationProposal['status'], string> = { pending: 'Pending proposal', approved: 'Accepted', declined: 'Kept current target', overridden: 'Overridden with your target', stale: 'Out of date', 'rolled-back': 'Rolled back' };
  return labels[status];
}
export function evaluationOutcomeLabel(outcome: AutomationEvaluation['outcome']): string {
  if (outcome === 'wellness-suppressed') return 'Wellness safeguard: progression paused';
  if (outcome === 'scope-not-matched') return 'Rule scope did not match this event';
  return outcome.replaceAll('-', ' ');
}
