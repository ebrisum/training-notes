import React from 'react';
import { StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import type { SensorPort, SensorSnapshot } from '../../contracts/sensors';
import { CAPABILITY_LABELS, recordableCapabilities, sensorStatusText } from '../../domain/sensorCapabilities';
import { ListRow, StatusDot, Text } from '../../design-system';

/** Compact sensor summary for recording; scanning and pairing live on the Sensors screen. */
export function SensorsPanel({ service, snapshot }: { service?: SensorPort; snapshot: SensorSnapshot | null }) {
  const connected = snapshot?.connected ?? [];
  return <View>
    {connected.map(device => <ListRow key={device.id} left={<StatusDot state="connected" />} label={device.name || 'Bluetooth sensor'}
      detail={[device.details ? sensorStatusText(device.details, 'connected') : 'Connected', ...recordableCapabilities(device.details?.capabilities ?? []).slice(0, 3).map(capability => CAPABILITY_LABELS[capability])].join(' · ')} />)}
    {service
      ? <ListRow label="Sensors" detail={connected.length ? 'Connect or manage sensors' : 'No sensors connected'} value="Open" onPress={() => router.push('/sensors')} />
      : <Text variant="small" muted style={styles.note}>Bluetooth connections are unavailable in this build.</Text>}
  </View>;
}
const styles = StyleSheet.create({ note: { paddingVertical: 8 } });
