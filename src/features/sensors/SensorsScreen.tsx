import React, { useState } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import { router } from "expo-router";
import { ChevronLeft, FileUp, HeartPulse, MapPin } from "lucide-react-native";
import type { KnownSensor, SensorDevice, SensorPort } from "../../contracts/sensors";
import {
  CAPABILITY_LABELS,
  isUnknownDevice,
  recordableCapabilities,
  sensorStatusText,
  unknownDeviceText,
} from "../../domain/sensorCapabilities";
import { ActionButton, Card, Chip, FormError, Screen, ScreenTitle, SectionLabel, StatusDot, Text, ToggleRow, tokens, useTheme } from "../../design-system";
import { useApp } from "../../presentation";
import { useSensors } from "./useSensors";

type Row = { id: string; name: string; details: KnownSensor | SensorDevice["details"] | undefined; autoConnect?: boolean };

export function SensorsScreen() {
  const { state } = useApp();
  const runtime = state.status === "ready" ? state.runtime : undefined;
  const service = runtime && !runtime.synthetic ? runtime.sensors : undefined;
  const theme = useTheme();
  return <Screen safeBottom>
    <Pressable accessibilityRole="link" accessibilityLabel="Back" onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} style={styles.back}>
      <ChevronLeft accessible={false} size={20} color={theme.forest} strokeWidth={1.8} /><Text style={{ color: theme.forest, fontSize: 14 }}>Back</Text>
    </Pressable>
    <ScreenTitle>Sensors</ScreenTitle>
    <Text muted style={styles.lead}>Each sensor shows what it can record. New ones are added to your metrics.</Text>
    <SensorsList service={service} unavailable={!runtime ? "Loading…" : runtime.synthetic ? "Sample data is on. Bluetooth sensors connect in the installed app with your own data." : !runtime.sensors ? "Bluetooth sensors need the installed Android or iPhone app." : null} />
  </Screen>;
}

/** The Sensors content, also used in Settings → Connections → Devices. */
export function SensorsList({ service, unavailable }: { service: SensorPort | undefined; unavailable: string | null }) {
  const theme = useTheme();
  const sensors = useSensors(service, { scanWhileOpen: !!service });
  const [open, setOpen] = useState<string | null>(null);
  const connected = sensors.snapshot?.connected ?? [];
  const isConnected = (id: string) => connected.some((device) => device.id === id);
  const yours: Row[] = [
    ...sensors.known.map((sensor) => ({ id: sensor.id, name: sensor.name, details: connected.find((device) => device.id === sensor.id)?.details ?? sensor, autoConnect: sensor.autoConnect })),
    ...connected.filter((device) => !sensors.known.some((sensor) => sensor.id === device.id)).map((device) => ({ id: device.id, name: device.name, details: device.details })),
  ];
  const nearby = sensors.nearby.filter((device) => !yours.some((row) => row.id === device.id));
  return <View>
    {unavailable ? <Card tone="dashed"><Text muted>{unavailable}</Text></Card> : null}
    <SectionLabel>Yours connect automatically</SectionLabel>
    {yours.length ? yours.map((row) => {
      const state = isConnected(row.id) ? "connected" : sensors.connecting === row.id ? "connecting" : "away";
      const details = row.details;
      return <View key={row.id} style={[styles.device, { borderColor: theme.border }]}>
        <Pressable accessibilityRole="button" accessibilityLabel={`${row.name}, ${details ? sensorStatusText(details, state) : state}`} accessibilityState={{ expanded: open === row.id }} onPress={() => setOpen(open === row.id ? null : row.id)} style={styles.top}>
          <StatusDot state={state === "connected" ? "connected" : state === "connecting" ? "connecting" : "off"} />
          <Text style={styles.name}>{row.name}</Text>
          <Text muted style={styles.status}>{details ? sensorStatusText(details, state) : ""}</Text>
        </Pressable>
        <Capabilities details={details} />
        {open === row.id ? <View style={styles.actions}>
          {row.autoConnect !== undefined ? <ToggleRow label="Connect automatically" value={row.autoConnect} onChange={(value) => void sensors.setAutoConnect(row.id, value)} /> : null}
          <View style={styles.buttons}>
            {state === "connected"
              ? <ActionButton label="Disconnect" disabled={!!sensors.connecting} onPress={() => void sensors.disconnect(row.id)} />
              : <ActionButton label="Connect" disabled={!!sensors.connecting || !sensors.nearby.some((device) => device.id === row.id)} onPress={() => void sensors.connect(row.id)} />}
            {row.autoConnect !== undefined ? <ActionButton kind="ghost" label="Forget" disabled={!!sensors.connecting} onPress={() => void sensors.forget(row.id)} /> : null}
          </View>
          {details && "manufacturer" in details && (details.manufacturer || details.model || details.firmware) ? <Text muted style={styles.small}>{[details.manufacturer, details.model, details.firmware ? `firmware ${details.firmware}` : undefined].filter(Boolean).join(" · ")}</Text> : null}
        </View> : null}
      </View>;
    }) : <Text muted style={styles.empty}>No sensors yet. Wake a sensor and connect it below.</Text>}

    <SectionLabel right={<Text muted style={styles.small}>{service ? sensors.searching ? "Bluetooth on" : "Paused" : "Off"}</Text>}>{sensors.searching ? "Nearby · searching" : "Nearby"}</SectionLabel>
    {nearby.map((device) => {
      const unknown = device.details ? isUnknownDevice(device.details) : true;
      return <View key={device.id} style={[styles.device, { borderColor: theme.border }, unknown ? { backgroundColor: theme.warningSurface } : null]}>
        <View style={styles.top}>
          <Text style={styles.name}>{device.name}</Text>
          <ActionButton label={sensors.connecting === device.id ? "Connecting…" : "Connect"} disabled={!!sensors.connecting} onPress={() => void sensors.connect(device.id)} style={styles.connect} />
        </View>
        {unknown ? <Text style={[styles.small, { color: theme.warningText }]}>{unknownDeviceText(device.details?.unknownNumberFields ?? 0)}</Text> : <Capabilities details={device.details} />}
      </View>;
    })}
    {service && !nearby.length ? <Text muted style={styles.empty}>{sensors.searching ? "Looking for sensors. Wake yours by moving it or putting it on." : "No other sensors found."}</Text> : null}
    <FormError message={sensors.error} />

    <SectionLabel>Also on this phone</SectionLabel>
    <PhoneRow icon={<MapPin accessible={false} size={18} color={theme.ink} strokeWidth={1.6} />} label="GPS & motion" detail="Location, speed, altitude, steps" />
    <PhoneRow icon={<HeartPulse accessible={false} size={18} color={theme.ink} strokeWidth={1.6} />} label={Platform.OS === "ios" ? "Apple Health" : "Health Connect"} detail="Not connected in this version" />
    <PhoneRow icon={<FileUp accessible={false} size={18} color={theme.ink} strokeWidth={1.6} />} label="Import a file" detail="GPX now · FIT and TCX later" onPress={() => router.push("/")} />
  </View>;
}

function Capabilities({ details }: { details: Row["details"] }) {
  const capabilities = details ? recordableCapabilities(details.capabilities) : [];
  if (!capabilities.length && details && details.unknownNumberFields > 0) return <Chip tone="warning" label={`Raw · ${details.unknownNumberFields} number field${details.unknownNumberFields === 1 ? "" : "s"}`} />;
  if (!capabilities.length) return null;
  return <View style={styles.chips}>{capabilities.map((capability) => <Chip key={capability} tone="soft" label={CAPABILITY_LABELS[capability]} />)}</View>;
}

function PhoneRow({ icon, label, detail, onPress }: { icon: React.ReactNode; label: string; detail: string; onPress?: () => void }) {
  const theme = useTheme();
  const body = <>{icon}<View style={{ flex: 1 }}><Text style={styles.rowLabel}>{label}</Text><Text muted style={styles.small}>{detail}</Text></View></>;
  return onPress
    ? <Pressable accessibilityRole="button" accessibilityLabel={`${label}, ${detail}`} onPress={onPress} style={({ pressed }) => [styles.phone, { borderColor: theme.border, opacity: pressed ? tokens.opacity.pressed : 1 }]}>{body}</Pressable>
    : <View style={[styles.phone, { borderColor: theme.border }]}>{body}</View>;
}

const styles = StyleSheet.create({
  back: { flexDirection: "row", alignItems: "center", gap: 2, minHeight: 44, alignSelf: "flex-start" },
  lead: { fontSize: 13.5, marginBottom: 4 },
  device: { paddingVertical: 12, paddingHorizontal: 14, borderTopWidth: 1, gap: 6 },
  top: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 44 },
  name: { fontSize: 14, fontFamily: tokens.font.semibold, flex: 1 },
  status: { fontSize: 12.5 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 5 },
  actions: { gap: 8, paddingTop: 4 },
  buttons: { flexDirection: "row", gap: 8 },
  connect: { minHeight: 44, paddingHorizontal: 14 },
  small: { fontSize: 12 },
  empty: { fontSize: 13, paddingVertical: 10 },
  phone: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, paddingVertical: 10, borderTopWidth: 1 },
  rowLabel: { fontSize: 14, fontFamily: tokens.font.medium },
});
