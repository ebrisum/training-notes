import React, { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import type { DesignerSnapshot, Draft, LookCheckResult } from "../../contracts/designer";
import { useDesignerTheme } from "../../design-system";
import { approveDraft, discardDraft, grantAlways, logActivity, previewStats, recipeRows, sizeDims, visualDef } from "../../domain/designer";
import { ModuleCard } from "./ModuleCard";
import { SandboxView } from "./SandboxView";
import { Btn, Check, DesignerScreen, Info, Label, ScreenTitle, T, TopBar } from "./ui";
import { useDesigner } from "./useDesigner";

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const daysLeft = (iso: string) => Math.max(0, Math.ceil((Date.parse(iso) - Date.now()) / 86_400_000));

/** Draft review: recipe tier (screens/AIDraft.dc.html) and sandbox tier (screens/Sandbox.dc.html). */
export function DraftReviewScreen() {
  const params = useLocalSearchParams<{ draft?: string }>();
  const designer = useDesigner();
  const theme = useDesignerTheme();
  const [showCode, setShowCode] = useState(false);
  const [look, setLook] = useState<LookCheckResult | null>(null);
  const snapshot = designer.data?.snapshot;
  const draft = snapshot?.drafts.find((item) => item.id === params.draft);
  const dashboard = snapshot?.dashboards.find((item) => item.id === draft?.dashboardId);
  if (!designer.data || !draft || !dashboard) return <DesignerScreen><TopBar back="Drafts" onBack={() => router.back()} /><T color={theme.muted} style={{ marginTop: 24 }}>{designer.error ?? (designer.data ? "This draft is no longer waiting. It may have expired or been handled." : "Opening…")}</T></DesignerScreen>;

  const sandbox = draft.module?.tier === "sandbox";
  const recipe = draft.module?.recipe;
  const add = async () => {
    const saved = await designer.mutate((s, now) => logActivity(approveDraft(s, draft.id, now), { at: now, client: draft.source, tool: draft.kind === "layout" ? "propose_layout" : "propose_module", level: 0, outcome: "allowed", detail: `Added to ${dashboard.name}` }));
    if (saved) router.dismissTo(`/designer?id=${dashboard.id}` as never);
  };
  const discard = async () => { if (await designer.mutate((s, now) => logActivity(discardDraft(s, draft.id), { at: now, client: draft.source, tool: "propose_module", level: 0, outcome: "denied", detail: "Draft discarded" }))) router.back(); };
  const answer = (allow: "no" | "once" | "always") => designer.mutate((s, now) => {
    let next: DesignerSnapshot = { ...s, drafts: s.drafts.map((item) => item.id === draft.id ? { ...item, pendingRequest: undefined } : item) };
    if (allow === "no") return logActivity(next, { at: now, client: draft.source, tool: "preview_stats", level: 1, outcome: "denied" });
    const values = draft.module ? previewStats(designer.stateOf(draft.module, dashboard.scope) ?? { kind: "no_data", message: "", subtitle: "" }) : [];
    if (allow === "always") next = grantAlways(next, draft.source);
    next = { ...next, outbox: [...next.outbox, { draftId: draft.id, tool: "preview_stats" as const, at: now, values: values.slice(0, 24) }].slice(-50) };
    return logActivity(next, { at: now, client: draft.source, tool: "preview_stats", level: 1, outcome: "allowed", detail: `${values.length} aggregate numbers${allow === "always" ? " · always for this AI" : " · once"}` });
  });
  const anchor = draft.placement?.after ?? draft.placement?.before ?? draft.placement?.replace;
  const anchorTitle = anchor ? dashboard.modules.find((m) => m.id === anchor)?.recipe?.title ?? anchor : null;

  return <DesignerScreen footer={<View style={{ flexDirection: "row", gap: 8 }}>
    <Btn kind="ground" label="Discard" height={50} size={14.5} style={{ paddingHorizontal: 18 }} disabled={designer.busy || designer.readOnly} onPress={() => void discard()} />
    {sandbox ? <Btn label="Code" height={50} size={14.5} style={{ paddingHorizontal: 18 }} onPress={() => setShowCode(!showCode)} />
      : <Btn label="Edit" height={50} size={14.5} style={{ paddingHorizontal: 18 }} disabled={!recipe} onPress={() => router.push(`/designer-builder?id=${dashboard.id}&draft=${draft.id}` as never)} />}
    <Btn testID="draft-add" kind="primary" label={sandbox ? "Add as experimental" : draft.kind === "layout" ? "Apply layout" : "Add to dashboard"} height={50} size={14.5} style={{ flex: 1 }} disabled={!draft.validation.ok || designer.busy || designer.readOnly} onPress={() => void add()} />
  </View>}>
    <TopBar back="Drafts" onBack={() => router.back()} right={<T size={12} color={theme.muted}>{sandbox ? "Sandbox · experimental" : draft.kind === "layout" ? "Layout change" : "Recipe · safe tier"}</T>} />
    <ScreenTitle>Draft from {draft.source}</ScreenTitle>
    <T size={12.5} color={theme.muted} style={{ marginTop: 4 }}>For {dashboard.name} · received {time(draft.receivedAt)} · expires in {daysLeft(draft.expiresAt)} days</T>
    {draft.prompt ? <View style={[styles.quote, { backgroundColor: theme.quote }]}>
      <T size={11} upper color={theme.muted} style={{ marginBottom: 4 }}>You asked</T>
      <T size={13} color={theme.inkSoft} style={{ lineHeight: 19 }}>“{draft.prompt}”</T>
    </View> : null}

    {draft.kind === "layout" ? <>
      <T size={19} weight={600} style={styles.h2}>Layout change · {draft.layoutDiff?.length ?? 0} steps</T>
      {(draft.layoutDiff ?? []).map((op, index) => <View key={index} style={[styles.kvRow, { borderColor: theme.divider }]}>
        <T size={13} color={theme.muted} style={{ width: 92 }}>{op.op === "move" ? "Move" : op.op === "resize" ? "Resize" : "Remove"}</T>
        <T size={13} style={{ flex: 1 }}>{dashboard.modules.find((m) => m.id === op.id)?.recipe?.title ?? op.id}{op.op === "resize" ? ` → ${op.size} (${sizeDims(op.size)})` : op.op === "move" ? (op.after ? ` after ${op.after}` : op.before ? ` before ${op.before}` : " to the end") : ""}</T>
      </View>)}
    </> : null}

    {recipe ? <>
      <T size={19} weight={600} style={styles.h2}>{recipe.title}</T>
      <View style={{ gap: 7 }}>{recipeRows(recipe, dashboard.scope, designer.data.capabilities).map((row) => <View key={row.key} style={{ flexDirection: "row", gap: 10 }}>
        <T size={13} color={theme.muted} style={{ width: 92 }}>{row.label}</T><T size={13} style={{ flex: 1 }}>{row.value}</T>
      </View>)}</View>
      <View style={[styles.lab, { flexDirection: "row", justifyContent: "space-between" }]}><Label>Preview with your data</Label><T size={11} color={theme.muted}>calculated on this phone</T></View>
      <View style={{ height: 196 }}><ModuleCard module={{ ...draft.module!, size: draft.module!.size === "XL" ? "L" : draft.module!.size }} state={designer.stateOf(draft.module!, dashboard.scope)} style={{ borderRadius: 12 }} /></View>
    </> : null}

    {sandbox && draft.module?.sandbox ? <>
      <T size={19} weight={600} style={styles.h2}>{draft.module.sandbox.title}</T>
      <T size={12.5} color={theme.inkSoft} style={{ lineHeight: 18 }}>No catalogue visual fits, so this draft brings its own drawing code. It runs sealed off and is drawn in the app’s colours and type.</T>
      <View style={[styles.sandboxBox, { backgroundColor: theme.surface, borderColor: theme.line }]}>
        <View style={[styles.badge, { backgroundColor: theme.draftBadgeBg }]}><T size={10} upper color={theme.draftText}>AI-made</T></View>
        <T size={13.5} weight={600}>{draft.module.sandbox.dataset}</T>
        {designer.data.snapshot.preferences.sandboxEnabled ? <SandboxView module={draft.module.sandbox} data={null} onChecked={setLook} /> : <T size={12} color={theme.muted} style={{ marginTop: 8 }}>Experimental modules are switched off in AI connection › Preferences.</T>}
      </View>
      {showCode ? <View style={[styles.code, { backgroundColor: theme.quote }]}><T size={11} color={theme.inkSoft} style={{ fontFamily: "monospace" }}>{draft.module.sandbox.code}</T></View> : null}
      <Label style={styles.lab}>Sandbox contract</Label>
      {[
        ["Sealed off", "No network, no storage, no access to other modules or the app."],
        ["Gets only what you approve", draft.module.sandbox.dataset],
        ["Styled by the app", "Colours, fonts and spacing are passed in as tokens. Its own colours are replaced."],
        ["Limits", "64 KB of code, 150 ms to draw, no animation loops. Re-checked after each app update."],
        [look ? `Look check ${look.passed === 5 ? "passed" : "result"} · ${look.passed} of 5` : "Look check · runs when drawn", look ? look.items.map((item) => item.note).join(" · ") : "Contrast, palette, type, stays inside its box, readable at size L."],
      ].map(([title, body], index) => <View key={index} style={[styles.ln, { borderColor: theme.divider }]}>
        <Check color={look && index === 4 && look.passed < 5 ? theme.reference : theme.accent} />
        <View style={{ flex: 1 }}><T size={13} weight={600}>{title}</T><T size={12.5} color={theme.inkSoft} style={{ lineHeight: 18 }}>{body}</T></View>
      </View>)}
    </> : null}

    <Label style={styles.lab}>Checked before you see it</Label>
    <View style={{ gap: 7 }}>
      {draft.validation.ok ? <>
        <CheckRow text={recipe ? "Recipe is valid and uses installed metrics only" : sandbox ? "Code passed the sandbox checks (size, no network, no storage)" : "Every module in this change exists"} />
        {recipe ? <CheckRow text={`${visualDef(recipe.visual.type).label} suits ${draft.validation.shape.replace(/_/g, " ")} data; size ${recipe.visual.size} is allowed for it`} /> : null}
        {draft.kind === "module" ? <CheckRow text={anchorTitle ? `${draft.placement?.replace ? "Replaces" : draft.placement?.before ? "Fits above" : "Fits below"} “${anchorTitle}”${draft.placement?.replace ? "" : ", nothing else moves"}` : "Goes at the end of the dashboard, nothing moves"} /> : null}
      </> : <View style={{ flexDirection: "row", gap: 8 }}><Info color={theme.error} /><T size={12.5} color={theme.error} style={{ flex: 1 }}>{draft.validation.message} ({draft.validation.code}) · fix attempts {draft.fixAttempts} of 3</T></View>}
      <View style={{ flexDirection: "row", gap: 8, alignItems: "flex-start" }}><Info color={theme.muted} /><T size={12.5} style={{ flex: 1, lineHeight: 17 }}>{draft.source} saw your available metrics and units, not your training records</T></View>
    </View>

    {draft.pendingRequest ? <View style={[styles.ask, { borderColor: theme.line, backgroundColor: theme.surface }]}>
      <T size={13.5} weight={600}>{draft.source} asks for more</T>
      <T size={12.5} color={theme.inkSoft} style={{ marginTop: 4, marginBottom: 10, lineHeight: 18 }}>{draft.pendingRequest.reason} At most 24 aggregate numbers, calculated on this phone. No second-by-second data.</T>
      <View style={{ flexDirection: "row", gap: 6 }}>
        <Btn kind="ground" label="Not now" height={40} style={{ flex: 1 }} onPress={() => void answer("no")} />
        <Btn label="Allow once" height={40} style={{ flex: 1, borderColor: theme.accent, backgroundColor: theme.surface }} onPress={() => void answer("once")} />
      </View>
      <Pressable accessibilityRole="button" onPress={() => void answer("always")} style={{ marginTop: 8, alignSelf: "center" }}><T size={12} color={theme.accent}>Always for {draft.source}</T></Pressable>
    </View> : null}
    {designer.error ? <T size={12.5} color={theme.error} style={{ marginTop: 10 }}>{designer.error}</T> : null}
  </DesignerScreen>;
}

function CheckRow({ text }: { text: string }) {
  const theme = useDesignerTheme();
  return <View style={{ flexDirection: "row", gap: 8, alignItems: "flex-start" }}><View style={{ marginTop: 2 }}><Check color={theme.accent} /></View><T size={12.5} style={{ flex: 1, lineHeight: 17 }}>{text}</T></View>;
}

export function draftTitle(draft: Draft): string {
  return draft.module?.recipe?.title ?? draft.module?.sandbox?.title ?? `Layout change · ${draft.layoutDiff?.length ?? 0} steps`;
}

const styles = StyleSheet.create({
  quote: { marginTop: 14, paddingVertical: 12, paddingHorizontal: 14, borderRadius: 12 },
  h2: { marginTop: 18, marginBottom: 10 },
  lab: { marginTop: 18, marginBottom: 8 },
  kvRow: { flexDirection: "row", paddingVertical: 8, borderTopWidth: 1 },
  ask: { marginTop: 16, paddingVertical: 12, paddingHorizontal: 14, borderRadius: 12, borderWidth: 1 },
  sandboxBox: { marginTop: 12, height: 210, borderWidth: 1, borderRadius: 12, padding: 12 },
  badge: { position: "absolute", right: 10, top: 10, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4, zIndex: 1 },
  code: { marginTop: 10, padding: 10, borderRadius: 8 },
  ln: { flexDirection: "row", gap: 8, paddingVertical: 9, borderTopWidth: 1 },
});
