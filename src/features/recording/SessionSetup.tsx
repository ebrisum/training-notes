import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Linking, ScrollView, StyleSheet, View } from 'react-native';
import type { RecordingMode } from '../../contracts/recording';
import type { RecordingSetup, RouteEffort, RouteSport, SessionRecommendations, SessionRoute, SessionStudioPort, SessionStudioView } from '../../contracts/sessionStudio';
import { sessionRouteToMap } from '../../domain/sessionStudio';
import { buildSessionMapRoute } from '../../domain/sessionMap';
import { Button, ChoiceGroup, Field, FormError, Header, Input, Section, Text, tokens, useTheme } from '../../design-system';
import { readableError } from '../../presentation/dateFields';
import { SessionRoutePanel } from '../session-map';
import { setupManualRate, setupPaceInput, setupTarget } from './sessionSetupView';
import { ActivityTiles, SetupCard } from './SetupCard';

export function SessionSetup({ studio, view, studioError, startError, onRetry, onStart, onBack, busy, children }: {
  studio?: SessionStudioPort; view: SessionStudioView | null; studioError: string | null; onRetry: () => void;
  startError?: string | null; onStart: (mode: RecordingMode, setup: RecordingSetup) => void; onBack: () => void; busy: boolean; children?: React.ReactNode;
}) {
  const theme = useTheme();
  const [flow, setFlow] = useState<'quick' | 'workout' | 'advanced'>('quick');
  const [moreDetails, setMoreDetails] = useState(false);
  const [mode, setMode] = useState<RecordingMode>('outdoor');
  const [sport, setSport] = useState<RouteSport>('run'); const [effort, setEffort] = useState<RouteEffort>('any');
  const [agendaId, setAgendaId] = useState('none');
  const [targetKind, setTargetKind] = useState<'none' | 'distance' | 'time'>('none'); const [targetText, setTargetText] = useState(''); const [rateText, setRateText] = useState('');
  const [route, setRoute] = useState<SessionRoute | null>(null); const [recommendations, setRecommendations] = useState<SessionRecommendations | null>(null);
  const previewRoute = useMemo(() => route ? sessionRouteToMap(route) : undefined, [route]);
  const emptyRoute = useMemo(() => buildSessionMapRoute([]), []);
  const [working, setWorking] = useState(false); const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false); const mounted = useRef(false); const prompting = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const disabled = busy || working;
  function selectAgenda(id: string) {
    setAgendaId(id); setRecommendations(null); setRoute(null);
    const item = view?.agenda.find(entry => entry.id === id);
    if (item?.sport) setSport(item.sport);
    setEffort(item?.effort ?? 'any');
    const plannedPace = item?.targetPaceSecondsPerKm;
    setRateText(item?.sport === 'run' && typeof plannedPace === 'number' ? setupPaceInput(plannedPace) : '');
    if (item?.distanceMeters != null) { setTargetKind('distance'); setTargetText(String(item.distanceMeters / 1000)); }
    else if (item?.durationSeconds != null) { setTargetKind('time'); setTargetText(String(item.durationSeconds / 60)); }
    else { setTargetKind('none'); setTargetText(''); }
  }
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
  function start() {
    setError(null);
    try {
      const target = setupTarget(targetKind, targetText); const workout = view?.agenda.find(item => item.id === agendaId);
      onStart(mode, { sport, effort, ...(workout ? { workout } : {}), ...(target ? { target } : {}), ...(mode === 'outdoor' && route ? { route } : {}) });
    } catch (failure) { setError(readableError(failure)); }
  }
  const options = recommendations?.routes ?? (view?.routes ?? []).filter(item => item.sport === sport);
  const agenda = view?.agenda.find(item => item.id === agendaId);
  return <View style={setupStyles.fill}><ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={setupStyles.content}>
    <Header title="Record session" />
    <ChoiceGroup label="Session setup" value={flow} disabled={disabled} onChange={setFlow} options={[{ value: 'quick', label: 'Quick start' }, { value: 'workout', label: 'Workout' }, { value: 'advanced', label: 'Advanced' }]} />
    <FormError message={studioError} />{studioError ? <Button label="Reload agenda and routes" secondary disabled={disabled} onPress={onRetry} /> : null}
    {flow === 'quick' ? <SetupCard title={agenda ? 'Selected workout' : 'Start freely'}><Text>{agenda ? agenda.title : 'Choose your activity and start. A target and route are optional.'}</Text><Button label={agenda ? 'Change selected workout' : 'Choose a workout from today’s agenda'} secondary disabled={disabled} onPress={() => setFlow('workout')} /></SetupCard> : null}
    {flow !== 'quick' ? <SetupCard title="Today’s agenda"><Section>
      {view ? <><ChoiceGroup label="Choose a planned session" value={agendaId} disabled={disabled} onChange={selectAgenda} options={[{ value: 'none', label: 'No planned session · record freely' }, ...view.agenda.map(item => ({ value: item.id, label: `${item.title} · ${item.plannedDate}` }))]} />{!view.agenda.length ? <Text variant="small" muted>Nothing is scheduled for today. You can still record your own session.</Text> : null}</> : <Text variant="small" muted>{studioError ? 'Agenda and saved routes could not be loaded. You can still record freely.' : studio ? 'Loading today’s agenda and saved routes…' : 'Record freely. Agenda and route suggestions are unavailable in this build.'}</Text>}
      {agenda ? <Section><Text variant="small" muted>{agenda.title}{agenda.targetWatts == null ? '' : ` · planned power ${agenda.targetWatts} W`}. Your recording keeps this selection for review.</Text>
        {agenda.effort && agenda.effort !== 'any' ? <Text variant="small" muted>Planned effort · {agenda.effort === 'z2' ? 'Zone 2' : agenda.effort === 'z3' ? 'Zone 3' : 'Easy'}</Text> : null}
        {agenda.targetHeartRateBpm != null ? <Text variant="small" muted>Planned heart rate · {agenda.targetHeartRateBpm} bpm</Text> : null}
        {agenda.targetPaceSecondsPerKm != null ? <Text variant="small" muted>Planned pace · {setupPaceInput(agenda.targetPaceSecondsPerKm)} min/km</Text> : null}
        {agenda.goal ? <Text variant="small" muted>Goal · {agenda.goal}</Text> : null}
        <Text variant="small" muted>Planned values are context, not recorded measurements. Your activity and session target remain editable.</Text>
      </Section> : null}
    </Section></SetupCard> : null}
    <SetupCard title="Activity"><ActivityTiles value={sport} disabled={disabled} onChange={value => { setSport(value); setRoute(null); setRecommendations(null); setRateText(''); }} />
    <ChoiceGroup label="Recording mode" value={mode} disabled={disabled} onChange={value => { setMode(value); if (value === 'indoor') setRoute(null); }} options={[{ value: 'outdoor', label: 'Outdoor · GPS' }, { value: 'indoor', label: 'Indoor · no GPS' }]} />
    </SetupCard>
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
    </Section></SetupCard> : mode === 'indoor' ? <Text variant="small" muted>Indoor mode records active time without phone GPS. Your selected target remains available for review.</Text> : route ? <SetupCard title="Selected route"><Text>{route.name} · {(route.distanceMeters / 1000).toFixed(1)} km</Text><Button label="Review or change route" secondary disabled={disabled} onPress={() => setFlow('advanced')} /></SetupCard> : null}
    {flow !== 'advanced' ? <Button label="Advanced setup · effort and routes" secondary disabled={disabled} onPress={() => setFlow('advanced')} /> : null}
    {flow !== 'advanced' ? <Button label={moreDetails ? 'Hide sensors and live fields' : 'More details · sensors and live fields'} secondary disabled={disabled} onPress={() => setMoreDetails(value => !value)} /> : null}
    {moreDetails || flow === 'advanced' ? <SetupCard title="Connected tools">{children}</SetupCard> : null}
  </ScrollView><View style={[setupStyles.footer, { backgroundColor: theme.paper, borderColor: theme.border }]}>
    <FormError message={error ?? startError ?? null} />
    <Button label={busy ? 'Starting…' : 'Start session'} disabled={disabled} onPress={start} />
    <Button label="Back to Journal" secondary disabled={disabled} onPress={onBack} />
  </View></View>;
}
const setupStyles = StyleSheet.create({ fill: { flex: 1 }, content: { width: '100%', maxWidth: tokens.layout.contentMax, alignSelf: 'center', padding: tokens.space.xl, gap: tokens.space.lg, paddingBottom: tokens.space.xl }, presets: { flexDirection: 'row', flexWrap: 'wrap', gap: tokens.space.sm }, footer: { width: '100%', maxWidth: tokens.layout.contentMax, alignSelf: 'center', borderTopWidth: tokens.layout.border, paddingHorizontal: tokens.space.xl, paddingVertical: tokens.space.md, gap: tokens.space.sm } });
