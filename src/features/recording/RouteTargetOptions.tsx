import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Linking, StyleSheet, View } from 'react-native';
import type { RecordingMode } from '../../contracts/recording';
import type { RouteEffort, RouteSport, SessionAgendaItem, SessionRecommendations, SessionRoute, SessionStudioPort, SessionStudioView } from '../../contracts/sessionStudio';
import { sessionRouteToMap } from '../../domain/sessionStudio';
import { buildSessionMapRoute } from '../../domain/sessionMap';
import { Button, ChoiceGroup, Field, FormError, Input, Section, Text, tokens } from '../../design-system';
import { readableError } from '../../presentation/dateFields';
import { SessionRoutePanel } from '../session-map';
import { setupManualRate, setupPaceInput, setupTarget } from './sessionSetupView';
import { SetupCard } from './SetupCard';

export type RouteTargetValue = { effort: RouteEffort; targetKind: 'none' | 'distance' | 'time'; targetText: string; route: SessionRoute | null };

export function initialRouteTarget(agenda: SessionAgendaItem | undefined): RouteTargetValue {
  return {
    effort: agenda?.effort ?? 'any',
    targetKind: agenda?.distanceMeters != null ? 'distance' : agenda?.durationSeconds != null ? 'time' : 'none',
    targetText: agenda?.distanceMeters != null ? String(agenda.distanceMeters / 1000) : agenda?.durationSeconds != null ? String(agenda.durationSeconds / 60) : '',
    route: null,
  };
}

/** Optional effort, target and route for Record set up (moved from the earlier set-up screen). Remount with a new key when the plan changes. */
export function RouteTargetOptions({ studio, view, sport, mode, agenda, disabled: blocked, onChange }: {
  studio?: SessionStudioPort; view: SessionStudioView | null; sport: RouteSport; mode: RecordingMode; agenda: SessionAgendaItem | undefined; disabled: boolean; onChange: (value: RouteTargetValue) => void;
}) {
  const initial = useMemo(() => initialRouteTarget(agenda), [agenda]);
  const [effort, setEffort] = useState<RouteEffort>(initial.effort);
  const [targetKind, setTargetKind] = useState<'none' | 'distance' | 'time'>(initial.targetKind); const [targetText, setTargetText] = useState(initial.targetText);
  const [rateText, setRateText] = useState(agenda?.sport === 'run' && typeof agenda.targetPaceSecondsPerKm === 'number' ? setupPaceInput(agenda.targetPaceSecondsPerKm) : '');
  const [route, setRoute] = useState<SessionRoute | null>(null); const [recommendations, setRecommendations] = useState<SessionRecommendations | null>(null);
  const previewRoute = useMemo(() => route ? sessionRouteToMap(route) : undefined, [route]);
  const emptyRoute = useMemo(() => buildSessionMapRoute([]), []);
  const [working, setWorking] = useState(false); const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false); const mounted = useRef(false); const prompting = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { onChange({ effort, targetKind, targetText, route: mode === 'outdoor' && route?.sport === sport ? route : null }); }, [effort, targetKind, targetText, route, mode, sport, onChange]);
  const disabled = blocked || working;
  const flow = 'advanced' as const;
  async function recommend(online: boolean) {
    if (!studio || inFlight.current || !mounted.current) return;
    inFlight.current = true; setWorking(true); setError(null);
    try {
      const target = setupTarget(targetKind, targetText);
      if (!target) throw new Error('Choose a distance or time target before requesting a route suggestion.');
      const manualRate = target.kind === 'time' ? setupManualRate(sport, rateText) : undefined;
      const result = await studio.recommend({ sport, effort, target, ...(manualRate === undefined ? {} : { manualRate }), online });
      if (mounted.current) setRecommendations(result);
    } catch (failure) { if (mounted.current) setError(readableError(failure)); }
    finally { inFlight.current = false; if (mounted.current) setWorking(false); }
  }
  function requestOnline() {
    if (disabled || prompting.current) return; prompting.current = true;
    Alert.alert('Generate a route online?', 'Your GPS start and generated waypoints are sent to the FOSSGIS/OpenStreetMap routing service, which logs route requests. Your training history stays local. Review the returned route before choosing it.', [
      { text: 'Cancel', style: 'cancel', onPress: () => { prompting.current = false; } },
      { text: 'Generate online', onPress: () => { prompting.current = false; void recommend(true); } },
    ], { cancelable: true, onDismiss: () => { prompting.current = false; } });
  }
  const options = recommendations?.routes ?? (view?.routes ?? []).filter(item => item.sport === sport);
  return <View style={setupStyles.content}>
    {flow === 'advanced' ? <SetupCard title="Effort"><ChoiceGroup label="Intended effort" value={effort} disabled={disabled} onChange={value => { setEffort(value); setRecommendations(null); }} options={[{ value: 'any', label: 'Any effort' }, { value: 'easy', label: 'Easy' }, { value: 'z2', label: 'Zone 2' }, { value: 'z3', label: 'Zone 3' }]} />
    <Text variant="small" muted>Effort is your label for this session, not a measured zone or a training prescription.</Text>
    </SetupCard> : null}
    <SetupCard title="Target · optional">
    {flow === 'advanced' ? <ChoiceGroup label="Session target" value={targetKind} disabled={disabled} onChange={value => { setTargetKind(value); setTargetText(''); setRecommendations(null); }} options={[{ value: 'none', label: 'No target' }, { value: 'distance', label: 'Distance' }, { value: 'time', label: 'Time' }]} /> : <>
      <Text variant="small" muted>{targetKind === 'none' ? 'No target · record for as long as you choose.' : targetKind === 'time' ? `Duration target · ${targetText} minutes` : `Distance target · ${targetText} km`}</Text>
      <View style={setupStyles.presets}><Button label="No target" secondary={targetKind !== 'none'} disabled={disabled} onPress={() => { setTargetKind('none'); setTargetText(''); setRecommendations(null); }} />{[15, 30, 60].map(minutes => <Button key={minutes} label={`${minutes} min`} secondary={targetKind !== 'time' || Number(targetText) !== minutes} disabled={disabled} onPress={() => { setTargetKind('time'); setTargetText(String(minutes)); setRecommendations(null); }} />)}</View>
    </>}
    {targetKind !== 'none' ? <Field label={targetKind === 'distance' ? 'Target distance (km)' : 'Target duration (minutes)'} hint={targetKind === 'time' ? 'Up to 1440 minutes (24 hours).' : undefined}><Input accessibilityLabel={targetKind === 'distance' ? 'Target distance in kilometers' : 'Target duration in minutes'} value={targetText} editable={!disabled} keyboardType="decimal-pad" onChangeText={value => { setTargetText(value); setRecommendations(null); }} /></Field> : null}
    <Text variant="small" muted>A target is a plan, not a measured result. Recording does not stop when you reach it.</Text>
    </SetupCard>
    {mode === 'outdoor' && flow === 'advanced' ? <SetupCard title="Route · optional"><Section>
      {targetKind === 'time' ? <Field label={sport === 'run' ? 'Optional estimated pace (min:sec/km)' : 'Optional estimated speed (km/h)'} hint="Use your own estimate when there is too little matching local history."><Input accessibilityLabel={sport === 'run' ? 'Estimated pace in minutes and seconds per kilometer' : 'Estimated cycling speed in kilometers per hour'} placeholder={sport === 'run' ? '5:30' : '25'} value={rateText} editable={!disabled} keyboardType={sport === 'run' ? 'default' : 'decimal-pad'} onChangeText={value => { setRateText(value); setRecommendations(null); }} /></Field> : null}
      {studio ? <>
        <Button label={working ? 'Preparing suggestions…' : 'Suggest from saved routes'} secondary disabled={disabled || targetKind === 'none' || !targetText.trim()} onPress={() => void recommend(false)} />
        {view?.onlineAvailable ? <Button label="Generate a route online…" secondary disabled={disabled || targetKind === 'none' || !targetText.trim()} onPress={requestOnline} /> : null}
        {recommendations ? <><Text variant="small" muted>{recommendations.basis === 'needs-rate' ? 'There is too little matching history. Enter your own pace or speed estimate, then try again.' : recommendations.targetMeters === null ? 'No target route distance is available.' : `Route distance to look for · ${(recommendations.targetMeters / 1000).toFixed(1)} km · ${recommendations.basis === 'history' ? `${recommendations.sampleCount} matching local sessions` : recommendations.basis === 'manual' ? 'your own pace/speed estimate' : 'your distance target'}`}</Text><FormError message={recommendations.onlineIssue ?? null} /><Button label="Browse all saved routes" secondary disabled={disabled} onPress={() => setRecommendations(null)} /></> : null}
      </> : null}
      {options.map(item => <Button key={item.id} label={`${route?.id === item.id ? 'Selected: ' : 'Use route: '}${item.name} · ${(item.distanceMeters / 1000).toFixed(1)} km`} secondary disabled={disabled} onPress={() => setRoute(item)} />)}
      {!options.length ? <Text variant="small" muted>No matching routes are available. A route is optional; GPS recording still captures the path you take.</Text> : null}
      {route ? <Button label="Skip route · record freely" secondary disabled={disabled} onPress={() => setRoute(null)} /> : <Text variant="small" muted>No route selected · record freely.</Text>}
      {route ? <Text>{route.name} · {(route.distanceMeters / 1000).toFixed(1)} km</Text> : null}
      <SessionRoutePanel route={emptyRoute} plannedRoute={previewRoute} showStreetControls showCharts={false} title={route ? 'Selected route preview' : 'Route preview'} />
      {route?.origin === 'online' ? <><Text variant="small" muted>Generated route · {route.provider ?? 'FOSSGIS/OpenStreetMap'}. Check suitability and access before following it.</Text><Text accessibilityRole="link" accent onPress={() => void Linking.openURL('https://routing.openstreetmap.de/about.html')}>Route provider: FOSSGIS / OSRM</Text><Text accessibilityRole="link" accent onPress={() => void Linking.openURL('https://www.openstreetmap.org/copyright')}>© OpenStreetMap contributors</Text><Text accessibilityRole="link" accent onPress={() => void Linking.openURL('https://www.openstreetmap.org/fixthemap')}>Fix the map</Text></> : null}
    </Section></SetupCard> : <Text variant="small" muted>Indoor sessions record active time without phone GPS.</Text>}
    <FormError message={error} />
  </View>;
}
const setupStyles = StyleSheet.create({ content: { gap: tokens.space.lg }, presets: { flexDirection: 'row', flexWrap: 'wrap', gap: tokens.space.sm } });
