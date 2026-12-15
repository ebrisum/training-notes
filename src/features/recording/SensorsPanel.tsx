import React, { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import type { SensorDevice, SensorPort, SensorSnapshot } from '../../contracts/sensors';
import { Button, Divider, FormError, Section, Text, sharedStyles } from '../../design-system';
import { readableError } from '../../presentation/dateFields';

export function SensorsPanel({ service, snapshot }: { service?: SensorPort; snapshot: SensorSnapshot | null }) {
  const [devices, setDevices] = useState<readonly SensorDevice[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [scanned, setScanned] = useState(false);
  const inFlight = useRef(false);
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  async function run(label: string, action: () => Promise<void>) {
    if (inFlight.current || !mounted.current) return;
    inFlight.current = true; setBusy(label); setError(null);
    try { await action(); } catch (failure) { if (mounted.current) setError(readableError(failure)); }
    finally { inFlight.current = false; if (mounted.current) setBusy(null); }
  }
  const connected = snapshot?.connected ?? [];
  return <Section>
    <Divider />
    {connected.length ? connected.map(device => <View key={device.id} style={sharedStyles.gap}>
      <Text variant="small">{device.name || 'Bluetooth sensor'} · Connected</Text>
      {service ? <Button label={`Disconnect ${device.name || 'sensor'}`} secondary disabled={!!busy} onPress={() => void run('Disconnecting…', () => service.disconnect(device.id))} /> : null}
    </View>) : <Text variant="small" muted>No Bluetooth sensors connected.</Text>}
    {service ? <>
      <Button label={busy ?? 'Connect a sensor'} secondary disabled={!!busy} onPress={() => void run('Scanning for 5 seconds…', async () => {
        const found = await service.scan();
        if (mounted.current) { setDevices(found); setScanned(true); }
      })} />
      {devices.filter(device => !connected.some(item => item.id === device.id)).map(device => <Button key={device.id} label={`Connect ${device.name || 'Bluetooth sensor'}`} secondary disabled={!!busy} onPress={() => void run('Connecting…', () => service.connect(device.id))} />)}
      {!busy && devices.length === 0 ? <Text variant="small" muted>{scanned ? 'No supported sensors found. Wake your sensor, then scan again.' : 'Use Connect a sensor to run a short Bluetooth scan.'}</Text> : null}
    </> : <Text variant="small" muted>Bluetooth connections are unavailable in this build.</Text>}
    <FormError message={error} />
    <Text variant="small" muted>Connected Bluetooth measurements that reach this app are saved with the session. Background delivery depends on the sensor and operating system.</Text>
    <Divider />
  </Section>;
}
