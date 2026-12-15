import React from 'react';
import type { SensorPort } from '../../contracts/sensors';
import { Section } from '../../design-system';
import { SensorsList } from '../sensors';

/** Settings → Connections → Devices shows the same list as the Sensors screen. */
export function DeviceConnections({ service }: { service?: SensorPort }) {
  return <Section><SensorsList service={service} unavailable={service ? null : 'Bluetooth controls are unavailable in this mode or build.'} /></Section>;
}
