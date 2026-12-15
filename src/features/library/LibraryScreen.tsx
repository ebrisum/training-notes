import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { Activity, Grid2X2, Info, Link2, Search, ShieldCheck, SlidersHorizontal, Sparkles } from 'lucide-react-native';
import { Header, Input, Loading, Screen, Status, Tag, Text, tokens, useTheme } from '../../design-system';
import { useApp } from '../../presentation';
import { SettingsRow } from './SettingsRow';
import { filterSettings } from './settingsModel';
import type { SettingsItem } from './settingsModel';
const icons = { recording: Activity, privacy: ShieldCheck, connections: Link2, dashboards: Grid2X2, tools: SlidersHorizontal, ai: Sparkles, about: Info };
export function LibraryScreen() {
  const { state, reload } = useApp(); const [query, setQuery] = useState(''); const theme = useTheme();
  const matches = filterSettings(query);
  function open(item: SettingsItem) {
    if (item.id === 'dashboards') router.push('/dashboards');
    else if (item.id === 'ai') router.push('/designer-ai' as never);
    else if (item.id === 'recording') router.push('/record-settings');
    else router.push({ pathname: '/settings-detail', params: { section: item.id } });
  }
  return <Screen keyboard><Header title="Settings" />
    {state.status !== 'ready' ? state.status === 'loading' ? <Loading /> : <Status title="Couldn’t open local storage" message="Your files are preserved. Try opening them again." retry={reload} /> : <>
      {state.runtime.synthetic ? <Tag>Synthetic development data</Tag> : null}
      <View style={[styles.search, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <Search accessible={false} color={theme.secondaryText} size={tokens.layout.icon} strokeWidth={tokens.layout.stroke} />
        <Input accessibilityLabel="Search settings" placeholder="Search settings" value={query} onChangeText={setQuery} autoCorrect={false} clearButtonMode="while-editing" style={styles.searchInput} />
      </View>
      <View>{matches.map(item => <SettingsRow key={item.id} title={item.title} description={item.description} icon={icons[item.id]} onPress={() => open(item)} />)}</View>
      {!matches.length ? <Status title="No matching settings" message="Try permissions, devices, export or training." /> : null}
      <Text variant="small" muted>Local controls and connected tools stay separate. Review what is shared before choosing an export destination.</Text>
    </>}
  </Screen>;
}
const styles = StyleSheet.create({ search: { flexDirection: 'row', alignItems: 'center', gap: tokens.space.sm, borderWidth: tokens.layout.border, borderRadius: tokens.radius.button, paddingHorizontal: tokens.space.md }, searchInput: { flex: 1, borderWidth: 0, paddingHorizontal: 0, backgroundColor: 'transparent' } });
