import React from 'react';
import { router, Tabs } from 'expo-router';
import type { BottomTabBarProps } from 'expo-router/js-tabs';
import { RecordingNavigation } from '../../src/features/recording';
import type { RecordingDestination } from '../../src/features/recording';
import { useApp } from '../../src/presentation';

const routeNames = { journal: 'index', dashboards: 'dashboards', calendar: 'calendar', settings: 'library' } as const;
function ApplicationTabBar({ state, emitter, navigateToTab, insets }: BottomTabBarProps) {
  const app = useApp();
  const current = state.routes[state.index]?.name;
  const active = (Object.keys(routeNames) as (keyof typeof routeNames)[]).find(key => routeNames[key] === current) ?? 'journal';
  function navigate(destination: RecordingDestination) {
    if (destination === 'record') { router.push('/recording'); return; }
    const route = state.routes.find(item => item.name === routeNames[destination]);
    if (!route) return;
    const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
    if (current !== route.name && !event.defaultPrevented) navigateToTab(route.key);
  }
  return <RecordingNavigation active={active} disabledRecord={app.state.status !== 'ready' || app.state.runtime.synthetic} bottomInset={insets.bottom} leftInset={insets.left} rightInset={insets.right} onNavigate={navigate} onLongPress={destination => {
    if (destination === 'record') return;
    const route = state.routes.find(item => item.name === routeNames[destination]);
    if (route) emitter.emit({ type: 'tabLongPress', target: route.key });
  }} />;
}
// Expo invokes this callback directly. Mount the hook-using tab bar as an element.
function renderApplicationTabBar(props: BottomTabBarProps) {
  return <ApplicationTabBar {...props} />;
}

export default function TabLayout() {
  return <Tabs tabBar={renderApplicationTabBar} screenOptions={{ headerShown: false }}>
    <Tabs.Screen name="index" options={{ title: 'Journal' }} />
    <Tabs.Screen name="dashboards" options={{ title: 'Dashboard' }} />
    <Tabs.Screen name="calendar" options={{ title: 'Calendar' }} />
    <Tabs.Screen name="library" options={{ title: 'Settings' }} />
  </Tabs>;
}
