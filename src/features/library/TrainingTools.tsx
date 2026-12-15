import React, { useEffect, useRef, useState } from 'react';
import { router } from 'expo-router';
import type { RecipePort } from '../../contracts/recipeInstallation';
import { Button, FormError, Section, Text } from '../../design-system';
import { readableError } from '../../presentation/dateFields';
import { SettingsRow } from './SettingsRow';

export function TrainingTools({ recipes }: { recipes: RecipePort }) {
  const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false); const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  async function openDefault() {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setError(null);
    try {
      const { activeDigest } = await recipes.list();
      if (!mounted.current) return;
      if (activeDigest) router.push({ pathname: '/dashboard', params: { recipe: activeDigest } });
      else router.push('/dashboards');
    } catch (failure) { if (mounted.current) setError(readableError(failure)); }
    finally { inFlight.current = false; if (mounted.current) setBusy(false); }
  }
  return <Section><Text variant="small" muted>Open the local tools you use. Rules and shared recipes require their own review before changing a plan.</Text>
    <SettingsRow title="Metrics" description="Inspect measurements and saved definitions" onPress={() => router.push('/metrics')} />
    <SettingsRow title="Open default dashboard" description={busy ? 'Opening your saved view…' : 'Your selected recipe or personal dashboards'} disabled={busy} onPress={() => void openDefault()} />
    <FormError message={error} />
    {error ? <Button label="Open your dashboards" secondary onPress={() => router.push('/dashboards')} /> : null}
    <SettingsRow title="Your dashboards" description="Choose and edit a named view" onPress={() => router.push('/dashboards')} />
    <SettingsRow title="Adjustment rules" description="Review proposals and recorded decisions" onPress={() => router.push('/rules')} />
    <SettingsRow title="Recipes" description="Included templates, import and reviewed export" onPress={() => router.push('/recipes')} />
    <SettingsRow title="Power targets and workouts" description="Versioned targets and local plans" onPress={() => router.push('/training')} />
    <SettingsRow title="Calendar import & export" description="Review schedule files and calendar sharing" onPress={() => router.push('/calendar-exchange')} />
  </Section>;
}
