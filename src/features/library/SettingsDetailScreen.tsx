import React, { useState } from 'react';
import { Linking, Platform, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import Constants from 'expo-constants';
import { Database, FileOutput, LockKeyhole, ShieldCheck } from 'lucide-react-native';
import { Button, ChoiceGroup, FormError, Header, Loading, Screen, Section, Status, Tag, Text } from '../../design-system';
import { useApp } from '../../presentation';
import type { AppRuntime } from '../../presentation';
import { readableError } from '../../presentation/dateFields';
import { DeviceConnections } from './DeviceConnections';
import { SettingsRow } from './SettingsRow';
import { TrainingTools } from './TrainingTools';
import { settingsSection } from './settingsModel';

const titles = { privacy: 'Data & Privacy', connections: 'Connections', tools: 'Training tools', about: 'About' };
export function SettingsDetailScreen() {
  const { section: requested } = useLocalSearchParams<{ section?: string }>();
  const section = settingsSection(requested);
  const { state, reload } = useApp();
  return <Screen safeBottom>
    <Header title={section ? titles[section] : 'Settings'} action={<Button label="Back" secondary onPress={() => router.canGoBack() ? router.back() : router.replace('/library')} />} />
    {!section ? <Status title="Setting not found" message="Return to Settings to choose an available option." /> : state.status !== 'ready' ? state.status === 'loading' ? <Loading /> : <Status title="Couldn’t open local storage" retry={reload} /> : <>
      {state.runtime.synthetic ? <Tag>Synthetic development data</Tag> : null}
      {section === 'privacy' ? <PrivacyDetails runtime={state.runtime} entryCount={state.entries.length} /> : section === 'connections' ? <ConnectionsDetails runtime={state.runtime} /> : section === 'tools' ? <TrainingTools recipes={state.runtime.recipes} /> : <AboutDetails />}
    </>}
  </Screen>;
}
function PrivacyDetails({ runtime, entryCount }: { runtime: AppRuntime; entryCount: number }) {
  const [error, setError] = useState<string | null>(null);
  return <>
    <Section><Text variant="caption" muted>YOUR DATA</Text>
      <SettingsRow title="Data ownership" description="Canonical records and original activity files stay on this device." icon={ShieldCheck} />
      <SettingsRow title="Local storage" description={runtime.storageLabel} value="On device" icon={Database} />
      <SettingsRow title="Your journal" description={`${entryCount} ${runtime.synthetic ? 'development examples' : 'entries'} · activity dates preserve their timezone`} />
      <SettingsRow title="Raw files & data" description="Inspect and share your journal JSON, GPS files and saved Bluetooth packets" icon={FileOutput} onPress={() => router.push('/journal-files')} />
      <SettingsRow title="Removed entries" description="Restore entries that were removed from the Journal" onPress={() => router.push({ pathname: '/journal-files', params: { view: 'removed' } })} />
    </Section>
    <Section><Text variant="caption" muted>PERMISSIONS & SHARING</Text>
      <SettingsRow title="App permissions" description="Open system controls for this app’s location and Bluetooth access" icon={LockKeyhole} onPress={() => { setError(null); void Linking.openSettings().catch(failure => setError(readableError(failure))); }} />
      <FormError message={error} />
      <Text variant="small" muted>Permissions are requested when you use the relevant recorder or device connection. System settings remain authoritative.</Text>
      <Text variant="small" muted>Calendar synchronization is optional. Sharing a raw activity file always uses the device share sheet.</Text>
    </Section>
    <Section><Text variant="caption" muted>SECURITY</Text><Text variant="small" muted>No app lock or app-managed encryption feature is configured in this version.</Text></Section>
  </>;
}
function ConnectionsDetails({ runtime }: { runtime: AppRuntime }) {
  const { tab: initialTab } = useLocalSearchParams<{ tab?: string }>();
  const [tab, setTab] = useState<'Devices' | 'Services' | 'Export'>(initialTab === 'Services' || initialTab === 'Export' ? initialTab : 'Devices');
  return <>
    <ChoiceGroup label="Connection settings" value={tab} onChange={setTab} options={[
      { value: 'Devices', label: 'Devices' }, { value: 'Services', label: 'Services' }, { value: 'Export', label: 'Export' },
    ]} />
    {tab === 'Devices' ? <DeviceConnections service={runtime.synthetic ? undefined : runtime.sensors} /> : tab === 'Services' ? <Section>
      <Text variant="heading" accessibilityRole="header">External services</Text>
      <Text muted>Choose an external connection separately from your local journal.</Text>
      <SettingsRow title="Synchronize calendars" description="Connect the dedicated Google calendar or review schedule file options" onPress={() => router.push('/calendar-exchange')} />
      <SettingsRow title="Activity file import" description="Open Journal to import a recorded GPX activity" onPress={() => router.push('/')} />
      <SettingsRow title="AI & MCP guide" description="Use an external assistant to prepare a recipe, then review it locally" onPress={() => router.push('/ai-guide')} />
      <Text variant="small" muted>Opening this screen does not contact an external service or authorize access to your journal.</Text>
    </Section> : <Section>
      <Text variant="heading" accessibilityRole="header">Choose an export</Text>
      <SettingsRow title="Recipe configurations" description="Review dashboard settings and selected templates before sharing JSON" icon={FileOutput} onPress={() => router.push('/recipes')} />
      <SettingsRow title="Calendar files" description="Open schedule import and reviewed calendar export" icon={FileOutput} onPress={() => router.push('/calendar-exchange')} />
      <SettingsRow title="Journal and activity data" description="Share the original GPS file, Bluetooth packets or journal record" icon={FileOutput} onPress={() => router.push('/journal-files')} />
      <Text variant="small" muted>Recipe export excludes journal measurements and GPS. Calendar export has its own review. These exports are not a full journal backup.</Text>
    </Section>}
  </>;
}
function AboutDetails() {
  const config = Constants.expoConfig;
  const build = Platform.OS === 'android' ? config?.android?.versionCode : Platform.OS === 'ios' ? config?.ios?.buildNumber : undefined;
  return <Section>
    <Text variant="heading">{config?.name ?? 'Training Notes'}</Text>
    <SettingsRow title="Version" description={config?.version ?? 'Version unavailable'} value={build == null ? undefined : `Build ${build}`} />
    <Text>A local-first training journal with optional dashboards and training tools.</Text>
    <Text variant="small" muted>Built with Expo, React Native, TypeScript and SQLite. Your personal journal does not require an account.</Text>
    <SettingsRow title="Appearance" description="Light and dark colors follow your device’s system appearance." />
    <SettingsRow title="Measurements" description="Metric units; activity dates retain their recorded timezone." />
    <View><Text variant="small" muted>Modern Analog · paper, ink and restrained forest accents.</Text></View>
  </Section>;
}
