export const settingsItems = [
  { id: 'privacy', title: 'Data & Privacy', description: 'Permissions, local storage and sharing', keywords: 'security encryption lock ownership files backup location bluetooth' },
  { id: 'recording', title: 'Recording & summary', description: 'Live pages, auto-pause and the summary per activity', keywords: 'activity profile fields laps alerts screen sensors metrics' },
  { id: 'connections', title: 'Connections', description: 'Devices, services and export', keywords: 'sensors bluetooth health sync calendar' },
  { id: 'dashboards', title: 'Dashboards', description: 'Your views and installed recipes', keywords: 'default layout widgets' },
  { id: 'tools', title: 'Training tools', description: 'Metrics, rules, power targets and workouts', keywords: 'plans recipes default dashboard calendar schedule import export' },
  { id: 'ai', title: 'AI connection', description: 'Connected AI apps, pairing code and what an AI may see', keywords: 'connections permissions proposals drafts' },
  { id: 'about', title: 'About', description: 'Version and app information', keywords: 'expo native local-first appearance theme dark light units metric version' },
] as const;
export type SettingsItem = typeof settingsItems[number];
export type SettingsSection = 'privacy' | 'connections' | 'tools' | 'about';
export function filterSettings(query: string): readonly SettingsItem[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return settingsItems.filter(item => words.every(word => `${item.title} ${item.description} ${item.keywords}`.toLowerCase().includes(word)));
}
export function settingsSection(value: unknown): SettingsSection | null { return value === 'privacy' || value === 'connections' || value === 'tools' || value === 'about' ? value : null; }
