/**
 * Shared building blocks for the core screens (docs/core-screens). Colours, type and spacing come
 * from the theme (tokens.json); no component sets its own hex values.
 */
import React from "react";
import { Pressable, StyleSheet, Switch, View } from "react-native";
import type { StyleProp, ViewStyle } from "react-native";
import { Activity, Bike, Dumbbell, Footprints, Mountain, PersonStanding, Waves } from "lucide-react-native";
import { Text, useTheme } from "./primitives";
import { tokens } from "./tokens";

/** Activity ids used by recording profiles. Journal sports map onto these (see sportForActivity). */
export type ActivityId = "run" | "ride" | "swim" | "strength" | "walk" | "hike" | "other";

const SPORT_ICONS = { run: Footprints, ride: Bike, bike: Bike, swim: Waves, strength: Dumbbell, walk: PersonStanding, hike: Mountain, other: Activity } as const;

/** Line icon for a sport or activity. Never an emoji. */
export function SportIcon({ sport, size = 20, color }: { sport: string; size?: number; color?: string }) {
  const theme = useTheme();
  const Icon = SPORT_ICONS[sport as keyof typeof SPORT_ICONS] ?? Activity;
  return <Icon accessible={false} size={size} color={color ?? theme.ink} strokeWidth={1.6} />;
}

export function ScreenTitle({ children, right }: { children: string; right?: React.ReactNode }) {
  return <View style={styles.titleRow}>
    <Text accessibilityRole="header" variant="title" style={styles.title}>{children}</Text>
    {right}
  </View>;
}

/** Small uppercase section label (10.5–11 px, muted). */
export function SectionLabel({ children, right, style }: { children: string; right?: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  const theme = useTheme();
  return <View style={[styles.labelRow, style]}>
    <Text variant="label" style={{ color: theme.secondaryText, textTransform: "uppercase", letterSpacing: 0.55 }}>{children}</Text>
    {right}
  </View>;
}

export function Card({ children, style, tone = "plain" }: { children: React.ReactNode; style?: StyleProp<ViewStyle>; tone?: "plain" | "accent" | "warning" | "dashed" }) {
  const theme = useTheme();
  const look: Record<typeof tone, ViewStyle> = {
    plain: { borderColor: theme.border, backgroundColor: theme.surface },
    accent: { borderColor: theme.forest, backgroundColor: theme.surface, borderWidth: 1.5 },
    warning: { borderColor: theme.warning, backgroundColor: theme.warningSurface },
    dashed: { borderColor: theme.control, borderStyle: "dashed", backgroundColor: "transparent" },
  };
  return <View style={[styles.card, look[tone], style]}>{children}</View>;
}

type ButtonKind = "primary" | "outline" | "ghost" | "danger";
/** Button with a fixed height (44 px minimum). `large` is the 58 px Start button. */
export function ActionButton({ label, onPress, kind = "outline", disabled = false, large = false, style, accessibilityHint, icon }: {
  label: string; onPress: () => void; kind?: ButtonKind; disabled?: boolean; large?: boolean; style?: StyleProp<ViewStyle>; accessibilityHint?: string; icon?: React.ReactNode;
}) {
  const theme = useTheme();
  const look: Record<ButtonKind, ViewStyle> = {
    primary: { backgroundColor: theme.forest },
    outline: { borderWidth: 1, borderColor: theme.control },
    ghost: {},
    danger: {},
  };
  const color = kind === "primary" ? theme.onAccent : kind === "danger" ? theme.error : kind === "ghost" ? theme.forest : theme.ink;
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityHint={accessibilityHint} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [styles.button, { height: large ? 58 : 44, borderRadius: large ? 14 : 10 }, look[kind], kind === "primary" && pressed ? { backgroundColor: theme.forestPressed } : null, { opacity: disabled ? tokens.opacity.disabled : pressed && kind !== "primary" ? tokens.opacity.pressed : 1 }, style]}>
    {icon}
    <Text style={{ color, fontSize: large ? 16.5 : 13.5, fontFamily: tokens.font.medium }}>{label}</Text>
  </Pressable>;
}

/** Filter / choice chip. `selected` uses ink fill as in the Journal reference; `soft` is a read-only tag. */
export function Chip({ label, selected = false, onPress, tone = "outline", icon }: { label: string; selected?: boolean; onPress?: () => void; tone?: "outline" | "soft" | "warning"; icon?: React.ReactNode }) {
  const theme = useTheme();
  if (!onPress) {
    const soft = tone === "warning" ? { backgroundColor: theme.warningSurface, borderColor: theme.warning } : { backgroundColor: theme.accentSurface, borderColor: theme.accentSurface };
    return <View style={[styles.tag, soft]}>{icon}<Text style={{ fontSize: 11.5, color: tone === "warning" ? theme.warningText : theme.forestPressed }}>{label}</Text></View>;
  }
  return <Pressable accessibilityRole="button" accessibilityState={{ selected }} accessibilityLabel={label} onPress={onPress} hitSlop={6}
    style={({ pressed }) => [styles.chip, selected ? { backgroundColor: theme.ink, borderColor: theme.ink } : { borderColor: theme.control }, { opacity: pressed ? tokens.opacity.pressed : 1 }]}>
    {icon}<Text style={{ fontSize: 12.5, color: selected ? theme.paper : theme.ink }}>{label}</Text>
  </Pressable>;
}

/** Two or more equal segments (e.g. Outdoor · GPS / Indoor · trainer). */
export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: readonly { value: T; label: string }[]; onChange: (value: T) => void; label: string }) {
  const theme = useTheme();
  return <View accessibilityRole="radiogroup" accessibilityLabel={label} style={[styles.segmented, { backgroundColor: theme.quiet }]}>
    {options.map((option) => {
      const on = option.value === value;
      return <Pressable key={option.value} accessibilityRole="radio" accessibilityState={{ checked: on }} accessibilityLabel={option.label} onPress={() => onChange(option.value)}
        style={[styles.segment, on ? { backgroundColor: theme.surface, borderColor: theme.border, borderWidth: 1 } : null]}>
        <Text style={{ fontSize: 13.5, fontFamily: on ? tokens.font.medium : tokens.font.body, color: on ? theme.ink : theme.inkMid }}>{option.label}</Text>
      </Pressable>;
    })}
  </View>;
}

export type DotState = "connected" | "connecting" | "off";
/** Filled accent = connected, amber ring = connecting, grey = off / not needed. */
export function StatusDot({ state }: { state: DotState }) {
  const theme = useTheme();
  const style = state === "connected" ? { backgroundColor: theme.forest } : state === "connecting" ? { borderWidth: 2, borderColor: theme.warning } : { backgroundColor: theme.control };
  return <View accessible={false} style={[styles.dot, style]} />;
}

/** Labelled switch row (≥ 44 px). */
export function ToggleRow({ label, detail, value, onChange, disabled = false }: { label: string; detail?: string; value: boolean; onChange: (value: boolean) => void; disabled?: boolean }) {
  const theme = useTheme();
  return <View style={[styles.row, { borderColor: theme.divider }]}>
    <View style={{ flex: 1 }}><Text style={{ fontSize: 14 }}>{label}</Text>{detail ? <Text muted style={{ fontSize: 12 }}>{detail}</Text> : null}</View>
    <Switch accessibilityLabel={label} value={value} disabled={disabled} onValueChange={onChange} trackColor={{ true: theme.forest, false: theme.control }} thumbColor={theme.surface} />
  </View>;
}

/** A tappable list row with label, value on the right and an optional chevron feel. */
export function ListRow({ label, detail, value, onPress, left }: { label: string; detail?: string; value?: string; onPress?: () => void; left?: React.ReactNode }) {
  const theme = useTheme();
  const body = <>
    {left}
    <View style={{ flex: 1 }}><Text style={{ fontSize: 14 }}>{label}</Text>{detail ? <Text muted style={{ fontSize: 12 }}>{detail}</Text> : null}</View>
    {value ? <Text style={{ fontSize: 13, color: onPress ? theme.forest : theme.secondaryText }}>{value}</Text> : null}
  </>;
  return onPress
    ? <Pressable accessibilityRole="button" accessibilityLabel={`${label}${value ? `, ${value}` : ""}`} onPress={onPress} style={({ pressed }) => [styles.row, { borderColor: theme.divider, opacity: pressed ? tokens.opacity.pressed : 1 }]}>{body}</Pressable>
    : <View style={[styles.row, { borderColor: theme.divider }]}>{body}</View>;
}

/** Workout structure: one block per step, width = duration share, height = intensity (0–1). */
export function StructureBar({ blocks, height = 28 }: { blocks: readonly { share: number; intensity: number }[]; height?: number }) {
  const theme = useTheme();
  const total = blocks.reduce((sum, block) => sum + block.share, 0) || 1;
  return <View accessible={false} style={[styles.structure, { height }]}>
    {blocks.map((block, index) => <View key={index} style={{ flex: block.share / total, height: Math.max(4, height * Math.min(1, Math.max(0.15, block.intensity))), backgroundColor: block.intensity >= 0.7 ? theme.forest : theme.series[1], borderRadius: 2 }} />)}
  </View>;
}

/** Saved / warning banner with an optional action (e.g. "Saved to your Journal" + Undo). */
export function Banner({ text, action, onAction, tone = "accent" }: { text: string; action?: string; onAction?: () => void; tone?: "accent" | "warning" }) {
  const theme = useTheme();
  return <View accessibilityRole="alert" style={[styles.banner, tone === "accent" ? { backgroundColor: theme.accentSurface } : { backgroundColor: theme.warningSurface, borderColor: theme.warning, borderWidth: 1 }]}>
    <Text style={{ flex: 1, fontSize: 13, color: tone === "accent" ? theme.forestPressed : theme.warningText }}>{text}</Text>
    {action && onAction ? <Pressable accessibilityRole="button" accessibilityLabel={action} onPress={onAction} hitSlop={10} style={styles.bannerAction}><Text style={{ fontSize: 13, fontFamily: tokens.font.semibold, color: theme.forest }}>{action}</Text></Pressable> : null}
  </View>;
}

/** "—" for missing values. Never 0. */
export const orDash = (value: string | number | null | undefined) => (value === null || value === undefined || value === "" ? "—" : String(value));

const styles = StyleSheet.create({
  titleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 52, gap: 8 },
  title: { flex: 1 },
  labelRow: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", marginTop: 22, marginBottom: 8 },
  card: { borderWidth: 1, borderRadius: 12, padding: 14 },
  button: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingHorizontal: 14 },
  chip: { minHeight: 32, flexDirection: "row", gap: 5, alignItems: "center", paddingHorizontal: 12, borderRadius: 999, borderWidth: 1 },
  tag: { alignSelf: "flex-start", flexDirection: "row", gap: 4, alignItems: "center", paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, borderWidth: 1 },
  segmented: { flexDirection: "row", borderRadius: 10, padding: 3, gap: 3 },
  segment: { flex: 1, minHeight: 40, alignItems: "center", justifyContent: "center", borderRadius: 8, borderColor: "transparent" },
  dot: { width: 10, height: 10, borderRadius: 5 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 52, paddingVertical: 8, borderTopWidth: 1 },
  structure: { flexDirection: "row", alignItems: "flex-end", gap: 2 },
  banner: { flexDirection: "row", alignItems: "center", gap: 10, borderRadius: 10, paddingHorizontal: 12, minHeight: 44 },
  bannerAction: { minHeight: 44, justifyContent: "center", paddingHorizontal: 4 },
});
