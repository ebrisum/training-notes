import React from 'react';
import type { PlanAdjustmentPreview, PlanRollbackPreview } from '../../contracts/proposalPlan';
import { Section, Text } from '../../design-system';

export function ProposalChange({ change }: { change: PlanAdjustmentPreview | PlanRollbackPreview }) {
  return <Section>
    <Text>{change.parameter.beforeWatts} W → {change.parameter.afterWatts} W</Text>
    {!change.workouts.length ? <Text variant="small" muted>No existing workouts change. This sets the default target for later workouts.</Text> : null}
    {change.workouts.map(item => <Text key={item.id} variant="small" muted>
      {item.title} · {item.localDate} · {item.blockIndexes.map(index => `Block ${index + 1}: ${item.before.blocks[index]?.watts} → ${item.after.blocks[index]?.watts} W`).join('; ')} · reviewed revision {item.revision}
    </Text>)}
  </Section>;
}
