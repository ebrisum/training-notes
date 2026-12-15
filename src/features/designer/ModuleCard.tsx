import React from "react";
import { Pressable, View } from "react-native";
import type { GestureResponderHandlers, StyleProp, ViewStyle } from "react-native";
import type { ModuleRef, ModuleState } from "../../contracts/designer";
import { useDesignerTheme, designerTokens, type DesignerPalette } from "../../design-system";
import { headline, Visual } from "./charts";
import { SandboxView } from "./SandboxView";
import { T } from "./ui";

const COMPACT = new Set(["stat", "stat_change", "goal_ring"]);

function Badge({ label, theme, tone = "plain" }: { label: string; theme: DesignerPalette; tone?: "plain" | "draft" | "error" }) {
  const bg = tone === "draft" ? theme.draftBadgeBg : tone === "error" ? theme.disabledBg : theme.accentSoft;
  const color = tone === "draft" ? theme.draftText : tone === "error" ? theme.error : theme.accentPressed;
  return <View style={{ paddingHorizontal: 5, paddingVertical: 1, borderRadius: 4, backgroundColor: bg }}><T size={9.5} upper color={color}>{label}</T></View>;
}

function Skeleton({ theme }: { theme: DesignerPalette }) {
  return <View accessibilityLabel="Loading" style={{ flex: 1, gap: 6 }}>
    <View style={{ height: 10, width: "60%", borderRadius: 3, backgroundColor: theme.disabledBg }} />
    <View style={{ height: 8, width: "80%", borderRadius: 3, backgroundColor: theme.disabledBg }} />
    <View style={{ flex: 1, borderRadius: 6, backgroundColor: theme.disabledBg, marginTop: 4 }} />
  </View>;
}

export interface ModuleCardProps {
  readonly module: ModuleRef;
  /** undefined = loading (skeleton in final size, no spinner) */
  readonly state: ModuleState | undefined;
  readonly selected?: boolean;
  readonly editing?: boolean;
  readonly dragging?: boolean;
  readonly onPress?: () => void;
  readonly onLongPress?: () => void;
  readonly onFix?: () => void;
  readonly onRemove?: () => void;
  readonly resizeHandlers?: GestureResponderHandlers;
  readonly style?: StyleProp<ViewStyle>;
  readonly sandboxData?: unknown;
}

/** Module anatomy (SPEC §8): ① title ② auto subtitle ③ headline ④ visual ⑤ caveat ⑥ badges. */
export function ModuleCard({ module, state, selected = false, editing = false, dragging = false, onPress, onLongPress, onFix, onRemove, resizeHandlers, style, sandboxData }: ModuleCardProps) {
  const theme = useDesignerTheme();
  const recipe = module.recipe;
  const title = recipe?.title ?? module.sandbox?.title ?? module.id;
  const visual = recipe?.visual.type ?? "table";
  const size = module.size;
  const compact = COMPACT.has(visual) && (size === "S" || size === "W") && state?.kind === "ready";
  const badges: { label: string; tone?: "plain" | "draft" | "error" }[] = [];
  if (module.origin === "ai") badges.push({ label: "AI-made", tone: "draft" });
  if (module.tier === "sandbox") badges.push({ label: "Experimental", tone: "draft" });
  if (state?.kind === "broken") badges.push({ label: "Broken", tone: "error" });
  const border: ViewStyle = selected
    ? { borderWidth: designerTokens.card.selectedBorder, borderColor: theme.accent }
    : { borderWidth: designerTokens.card.border, borderColor: theme.line };
  const pad = { paddingHorizontal: designerTokens.card.paddingX - (selected ? 1 : 0), paddingVertical: designerTokens.card.paddingY - (selected ? 1 : 0) };
  const label = `${title}. ${state?.kind === "ready" ? [state.subtitle, state.caveat].filter(Boolean).join(". ") : state?.kind === "no_data" || state?.kind === "device_missing" || state?.kind === "broken" ? state.message : "Loading"}`;

  let body: React.ReactNode;
  if (!state) body = <Skeleton theme={theme} />;
  else if (state.kind === "device_missing" || state.kind === "no_data" || state.kind === "broken") {
    body = <>
      <T size={12.5} weight={600} numberOfLines={1}>{title}</T>
      {size !== "S" ? <T size={11} color={theme.muted} numberOfLines={1} style={{ marginTop: 2 }}>{state.subtitle}</T> : null}
      <View style={{ flex: 1, justifyContent: "center" }}>
        <T size={12} color={state.kind === "broken" ? theme.error : theme.inkMid} numberOfLines={2}>{state.message}</T>
        {state.kind === "broken" ? <View style={{ flexDirection: "row", gap: 12, marginTop: 4 }}>
          {onFix ? <Pressable accessibilityRole="button" onPress={onFix} hitSlop={8}><T size={12} weight={600} color={theme.accent}>Fix</T></Pressable> : null}
          {onRemove ? <Pressable accessibilityRole="button" onPress={onRemove} hitSlop={8}><T size={12} weight={600} color={theme.error}>Remove</T></Pressable> : null}
        </View> : null}
      </View>
    </>;
  } else if (module.tier === "sandbox" && module.sandbox) {
    body = <><T size={12.5} weight={600} numberOfLines={1}>{title}</T><T size={11} color={theme.muted} numberOfLines={1}>{module.sandbox.dataset}</T><SandboxView module={module.sandbox} data={sandboxData ?? null} /></>;
  } else if (compact) {
    const head = headline(state.data, visual);
    body = <>
      <T size={10.5} upper color={theme.muted} numberOfLines={2}>{title}</T>
      {visual === "goal_ring" ? <Visual visual={visual} data={state.data} size={size} /> : <View style={{ marginTop: "auto" }}>
        <View style={{ flexDirection: "row", alignItems: "baseline", gap: 6, flexWrap: "wrap" }}>
          <T size={size === "S" ? 30 : 30} weight={500} style={{ lineHeight: 32 }}>{head?.value ?? "–"}</T>
          <T size={12} color={theme.muted} numberOfLines={1} style={{ flexShrink: 1 }}>{[head?.unit, state.caveat].filter(Boolean).join(" · ")}</T>
        </View>
        {head?.note ? <T size={10.5} color={theme.accent} numberOfLines={1}>{head.note}</T> : null}
      </View>}
    </>;
  } else {
    const head = headline(state.data, visual);
    const big = size === "L" || size === "XL" ? 40 : 24;
    body = <>
      <T size={12.5} weight={600} numberOfLines={1}>{title}</T>
      <T size={11} color={theme.muted} numberOfLines={size === "T" ? 2 : 1} style={{ marginTop: 2 }}>{state.subtitle}</T>
      {head ? <T size={big} weight={500} style={{ marginTop: 8 }}>{head.value} {head.unit ? <T size={12} color={theme.muted}>{head.unit}</T> : null}</T> : null}
      <Visual visual={visual} data={state.data} size={size} axisFromZero={recipe?.visual.axisFromZero} colorBy={recipe?.visual.colorBy} trendLine={recipe?.visual.trendLine} />
      {/* One-row cards have no room for a caveat line; it stays in the accessibility label and the recipe sheet. */}
      {state.caveat && size !== "W" && size !== "S" ? <T size={10.5} color={theme.muted} numberOfLines={1} style={{ marginTop: 4 }}>{state.caveat}</T> : null}
    </>;
  }

  return <Pressable
    accessibilityRole={editing ? "button" : "summary"}
    accessibilityLabel={label}
    accessibilityState={{ selected }}
    accessibilityHint={editing ? "Tap to select. Hold to drag to a new place." : undefined}
    onPress={onPress}
    onLongPress={onLongPress}
    delayLongPress={350}
    style={[{ flex: 1, backgroundColor: theme.surface, borderRadius: designerTokens.card.radius, overflow: "hidden", opacity: dragging ? 0.55 : 1 }, border, pad, style]}>
    {badges.length ? <View style={{ position: "absolute", right: 8, top: 8, flexDirection: "row", gap: 4, zIndex: 1 }}>{badges.map((badge) => <Badge key={badge.label} label={badge.label} tone={badge.tone} theme={theme} />)}</View> : null}
    {body}
    {selected && editing ? <View {...resizeHandlers} accessibilityLabel="Resize" hitSlop={12} style={{ position: "absolute", right: 0, bottom: 0, width: 28, height: 28 }}>
      <View style={{ position: "absolute", right: 5, bottom: 5, width: 10, height: 10, borderRightWidth: 2, borderBottomWidth: 2, borderColor: theme.accent, borderBottomRightRadius: 3 }} />
    </View> : null}
  </Pressable>;
}
