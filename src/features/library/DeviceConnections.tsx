import React, { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import type { SensorDevice, SensorPort, SensorSnapshot } from '../../contracts/sensors';
import { Button, FormError, Section, Text, sharedStyles } from '../../design-system';
import { readableError } from '../../presentation/dateFields';
import { SettingsRow } from './SettingsRow';
import { Bluetooth } from 'lucide-react-native';

export function DeviceConnections({ service }: { service?: SensorPort }) {
  const [snapshot, setSnapshot] = useState<SensorSnapshot | null>(null);
  const [devices, setDevices] = useState<readonly SensorDevice[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [scanned, setScanned] = useState(false);
  const mounted = useRef(false); const inFlight = useRef(false);
  useEffect(() => {
    mounted.current = true;
    function read() { if (!mounted.current) return; try { setSnapshot(service?.snapshot() ?? null); } catch (failure) { setError(readableError(failure)); } }
    void Promise.resolve().then(read);
    const timer = setInterval(read, 1000);
    return () => { mounted.current = false; clearInterval(timer); };
  }, [service]);
  async function run(label: string, action: () => Promise<void>) {
    if (!mounted.current || inFlight.current) return;
    inFlight.current = true; setBusy(label); setError(null);
    try { await action(); if (mounted.current) setSnapshot(service?.snapshot() ?? null); }
    catch (failure) { if (mounted.current) setError(readableError(failure)); }
    finally { inFlight.current = false; if (mounted.current) setBusy(null); }
  }
  const connected = snapshot?.connected ?? [];
  const nearby = devices.filter(device => !connected.some(item => item.id === device.id));
  return <Section><Text variant="heading" accessibilityRole="header">Bluetooth devices</Text>
    {connected.length ? connected.map(device => <View key={device.id} style={sharedStyles.gap}>
      <SettingsRow title={device.name || 'Bluetooth sensor'} description="Live Bluetooth connection" value="Connected" icon={Bluetooth} />
      {service ? <Button label={`Disconnect ${device.name || 'sensor'}`} secondary disabled={!!busy} onPress={() => void run('Disconnecting…', () => service.disconnect(device.id))} /> : null}
    </View>) : <Text muted>No Bluetooth sensors connected.</Text>}
    {service ? <>
      <Button label={busy ?? 'Connect a device'} secondary disabled={!!busy} onPress={() => void run('Scanning for 5 seconds…', async () => {
        const found = await service.scan();
        if (mounted.current) { setDevices(found); setScanned(true); }
      })} />
      {nearby.map(device => <SettingsRow key={device.id} icon={Bluetooth} title={device.name || 'Bluetooth sensor'} description="Found nearby · tap to connect" disabled={!!busy} onPress={() => void run('Connecting…', () => service.connect(device.id))} />)}
      {scanned && !nearby.length && !busy ? <Text variant="small" muted>No additional supported devices found. Wake your sensor and try again.</Text> : null}
    </> : <Text muted>Bluetooth controls are unavailable in this mode or build.</Text>}
    <FormError message={error} />
    <Text variant="small" muted>Scans run only when you choose Connect a device. Supported Bluetooth packets received during active recording are saved with the session. Background delivery depends on your phone and connection.</Text>
  </Section>;
}
