import React from "react";
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import type { StyleProp, TextProps, TextStyle, ViewStyle } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";
import { designerFonts, useDesignerTheme, useFontsLoaded, type DesignerPalette } from "../../design-system";

type Weight = 400 | 500 | 600;
export function useFont() {
  const loaded = useFontsLoaded();
  return (weight: Weight = 400, display = false): TextStyle => {
    if (!loaded) return display ? { fontFamily: Platform.select({ ios: "Georgia", default: "serif" }) } : { fontWeight: String(weight) as TextStyle["fontWeight"] };
    if (display) return { fontFamily: designerFonts.display };
    return { fontFamily: weight === 600 ? designerFonts.semibold : weight === 500 ? designerFonts.medium : designerFonts.regular };
  };
}

export function T({ size = 13, weight = 400, color, display = false, upper = false, style, ...props }: TextProps & { size?: number; weight?: Weight; color?: string; display?: boolean; upper?: boolean }) {
  const theme = useDesignerTheme();
  const font = useFont();
  return <Text {...props} style={[{ color: color ?? theme.ink, fontSize: size, fontVariant: ["tabular-nums"] }, font(weight, display), upper ? { textTransform: "uppercase", letterSpacing: size * 0.05 } : null, style]} />;
}

export const Label = ({ children, style, color }: { children: React.ReactNode; style?: StyleProp<TextStyle>; color?: string }) => {
  const theme = useDesignerTheme();
  return <T size={11} upper color={color ?? theme.muted} style={[{ letterSpacing: 0.66 }, style]}>{children}</T>;
};

export function DesignerScreen({ children, footer, scroll = true, scrollEnabled = true, wide = false }: { children: React.ReactNode; footer?: React.ReactNode; scroll?: boolean; scrollEnabled?: boolean; wide?: boolean }) {
  const theme = useDesignerTheme();
  const content = <View style={[styles.content, wide ? styles.wide : null]}>{children}</View>;
  return <SafeAreaView edges={["top", "left", "right", "bottom"]} style={[styles.fill, { backgroundColor: theme.ground }]}>
    {scroll ? <ScrollView scrollEnabled={scrollEnabled} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scroll}>{content}</ScrollView> : content}
    {footer ? <View style={[styles.footer, wide ? styles.wide : null]}>{footer}</View> : null}
  </SafeAreaView>;
}

export function ChevronLeft({ color, size = 16 }: { color: string; size?: number }) {
  return <Svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth={1.6}><Path d="M10 3 5 8l5 5" /></Svg>;
}
export function Sparkle({ color, size = 18 }: { color: string; size?: number }) {
  return <Svg width={size} height={size} viewBox="0 0 18 18" fill="none" stroke={color} strokeWidth={1.5}><Path d="M9 2v3M9 13v3M2 9h3M13 9h3M4 4l2 2M12 12l2 2M14 4l-2 2M6 12l-2 2" /></Svg>;
}
export function PlusIcon({ color, size = 16 }: { color: string; size?: number }) {
  return <Svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth={1.6}><Path d="M8 3v10M3 8h10" /></Svg>;
}
export function Check({ color, size = 14 }: { color: string; size?: number }) {
  return <Svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth={2}><Path d="m3 8 3 3 7-7" /></Svg>;
}
export function Info({ color, size = 14 }: { color: string; size?: number }) {
  return <Svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth={1.6}><Path d="M8 2a6 6 0 1 1 0 12A6 6 0 0 1 8 2zM8 7v4M8 5v.01" /></Svg>;
}
export function Arrow({ up, color }: { up: boolean; color: string }) {
  return <Svg width={14} height={14} viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth={1.6}><Path d={up ? "M3 10l5-5 5 5" : "M3 6l5 5 5-5"} /></Svg>;
}
export function UndoIcon({ color }: { color: string }) {
  return <Svg width={15} height={15} viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth={1.6}><Path d="M5 4 2 7l3 3" /><Path d="M2 7h8a4 4 0 0 1 0 8H8" /></Svg>;
}

/** Top bar: back link left, optional right content (44 px high). */
export function TopBar({ back, onBack, right }: { back: string; onBack: () => void; right?: React.ReactNode }) {
  const theme = useDesignerTheme();
  return <View style={styles.topBar}>
    <Pressable accessibilityRole="link" accessibilityLabel={`Back to ${back}`} onPress={onBack} hitSlop={8} style={styles.back}>
      <ChevronLeft color={theme.ink} /><T size={15}>{back}</T>
    </Pressable>
    {right}
  </View>;
}

export const ScreenTitle = ({ children }: { children: React.ReactNode }) => <T accessibilityRole="header" display size={31} style={{ marginTop: 6, lineHeight: 36 }}>{children}</T>;

type ButtonKind = "primary" | "outline" | "ground" | "ghost" | "danger";
export function Btn({ label, onPress, kind = "outline", height = 44, disabled = false, style, size = 13, accessibilityLabel, testID, children }: { label?: string; testID?: string; onPress?: () => void; kind?: ButtonKind; height?: number; disabled?: boolean; style?: StyleProp<ViewStyle>; size?: number; accessibilityLabel?: string; children?: React.ReactNode }) {
  const theme = useDesignerTheme();
  const look: Record<ButtonKind, ViewStyle> = {
    primary: { backgroundColor: theme.accent },
    outline: { borderWidth: 1, borderColor: theme.control },
    ground: { borderWidth: 1, borderColor: theme.control, backgroundColor: theme.ground },
    ghost: {},
    danger: {},
  };
  const color = kind === "primary" ? theme.onAccent : kind === "danger" ? theme.error : theme.ink;
  return <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? label} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [styles.btn, { height, borderRadius: height >= 50 ? 10 : 9 }, look[kind], kind === "primary" && pressed ? { backgroundColor: theme.accentPressed } : null, { opacity: disabled ? 0.5 : pressed && kind !== "primary" ? 0.65 : 1 }, style]}>
    {children ?? <T size={size} weight={kind === "primary" ? 500 : 400} color={color}>{label}</T>}
  </Pressable>;
}

export function Chip({ label, dashed = false, tone = "accent", onPress }: { label: string; dashed?: boolean; tone?: "accent" | "draft"; onPress?: () => void }) {
  const theme = useDesignerTheme();
  const style: ViewStyle = dashed ? { borderWidth: 1, borderStyle: "dashed", borderColor: tone === "draft" ? theme.draftBorder : theme.control } : { backgroundColor: theme.accentSoft };
  const body = <View style={[styles.chip, style]}><T size={12.5} color={dashed && tone === "draft" ? theme.draftText : theme.accentPressed}>{label}</T></View>;
  return onPress ? <Pressable accessibilityRole="button" onPress={onPress}>{body}</Pressable> : body;
}

/** Segmented control on the #E9E5DC track (Catalogue / From a metric / Ask AI, Week / Month). */
export function Segmented<K extends string>({ options, value, onChange, height = 38 }: { options: readonly { key: K; label: string }[]; value: K; onChange: (key: K) => void; height?: number }) {
  const theme = useDesignerTheme();
  return <View accessibilityRole="tablist" style={[styles.segment, { backgroundColor: theme.segment }]}>
    {options.map((option) => {
      const on = option.key === value;
      return <Pressable key={option.key} accessibilityRole="tab" accessibilityState={{ selected: on }} onPress={() => onChange(option.key)} style={[styles.segmentItem, { height, backgroundColor: on ? theme.surface : "transparent" }]}>
        <T size={13} weight={on ? 600 : 400} color={on ? theme.ink : theme.inkSoft}>{option.label}</T>
      </Pressable>;
    })}
  </View>;
}

/** Pill choice (Show as, empty behaviour). Disabled options keep their place with a dashed outline. */
export function Pill({ label, on, disabled = false, onPress, height = 40 }: { label: string; on: boolean; disabled?: boolean; onPress?: () => void; height?: number }) {
  const theme = useDesignerTheme();
  const style: ViewStyle = on ? { backgroundColor: theme.accent, borderColor: theme.accent } : disabled ? { borderColor: theme.disabledBorder, borderStyle: "dashed" } : { backgroundColor: theme.surface, borderColor: theme.control };
  return <Pressable accessibilityRole="button" accessibilityState={{ selected: on, disabled }} disabled={disabled} onPress={onPress} style={[styles.pill, { height }, style]}>
    <T size={disabled ? 12.5 : 13} color={on ? theme.onAccent : disabled ? theme.faint : theme.ink}>{label}</T>
  </Pressable>;
}

export function Card({ children, style, palette }: { children: React.ReactNode; style?: StyleProp<ViewStyle>; palette?: DesignerPalette }) {
  const current = useDesignerTheme();
  const theme = palette ?? current;
  return <View style={[{ backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.line, borderRadius: 12 }, style]}>{children}</View>;
}

export function DraftCallout({ title, body, onPress }: { title: string; body: string; onPress: () => void }) {
  const theme = useDesignerTheme();
  return <Pressable accessibilityRole="button" onPress={onPress} style={[styles.callout, { borderColor: theme.draftBorder, backgroundColor: theme.draftBg }]}>
    <View style={[styles.calloutIcon, { backgroundColor: theme.draftBadgeBg }]}><Sparkle color={theme.draftIcon} /></View>
    <View style={{ flex: 1, gap: 3 }}><T size={14} weight={600}>{title}</T><T size={12} color={theme.inkMid} style={{ lineHeight: 17 }}>{body}</T></View>
  </Pressable>;
}

export const styles = StyleSheet.create({
  fill: { flex: 1 },
  scroll: { flexGrow: 1 },
  content: { paddingTop: 18, paddingHorizontal: 16, paddingBottom: 20, flexGrow: 1 },
  wide: { paddingHorizontal: 24 },
  footer: { paddingHorizontal: 16, paddingBottom: 12, paddingTop: 8 },
  topBar: { height: 44, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  back: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44 },
  btn: { alignItems: "center", justifyContent: "center", paddingHorizontal: 10 },
  chip: { paddingVertical: 6, paddingHorizontal: 10, borderRadius: 999 },
  segment: { flexDirection: "row", borderRadius: 10, padding: 3 },
  segmentItem: { flex: 1, alignItems: "center", justifyContent: "center", borderRadius: 8 },
  pill: { paddingHorizontal: 14, borderRadius: 999, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  callout: { marginTop: 20, flexDirection: "row", gap: 12, alignItems: "center", padding: 14, borderRadius: 12, borderWidth: 1.5, borderStyle: "dashed" },
  calloutIcon: { width: 38, height: 38, borderRadius: 9, alignItems: "center", justifyContent: "center" },
  row: { flexDirection: "row", alignItems: "center" },
});

/** Always visible while the designer runs on the generated sample journal (synthetic data stays labelled). */
export function SampleBanner({ onSwitchOff }: { onSwitchOff?: () => void }) {
  const theme = useDesignerTheme();
  return <View accessibilityRole="summary" accessibilityLabel="Sample data. Generated journal, kept apart from your own sessions." style={{ flexDirection: "row", alignItems: "center", gap: 10, marginTop: 10, paddingVertical: 8, paddingHorizontal: 12, borderRadius: 9, backgroundColor: theme.draftBg, borderWidth: 1, borderColor: theme.draftBorder }}>
    <View style={{ flex: 1 }}>
      <T size={10.5} upper weight={600} color={theme.draftIcon}>Sample data</T>
      <T size={12} color={theme.inkSoft}>Generated journal, kept apart from your own sessions and dashboards.</T>
    </View>
    {onSwitchOff ? <Pressable accessibilityRole="button" onPress={onSwitchOff} hitSlop={8}><T size={12.5} weight={600} color={theme.accent}>Use mine</T></Pressable> : null}
  </View>;
}
