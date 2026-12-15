import React, { useState } from "react";
import { Pressable, Share, StyleSheet, Switch, TextInput, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import type { DashboardScope, ModuleRef } from "../../contracts/designer";
import { useDesignerTheme } from "../../design-system";
import {
  exportLayout, importLayout, layoutLink, MEASURE_LABELS, moduleId, packModules, rangeLabel, sportLabel, STARTER_TEMPLATES, templateFit, type ImportReport,
} from "../../domain/designer";
import { Btn, DesignerScreen, Label, ScreenTitle, T, TopBar, useFont } from "./ui";
import { useDesigner } from "./useDesigner";

function Mini({ modules }: { modules: readonly Pick<ModuleRef, "id" | "size">[] }) {
  const theme = useDesignerTheme();
  const packed = packModules(modules, "phone");
  return <View style={[styles.mini, { backgroundColor: theme.quote }]}>
    {packed.placed.slice(0, 6).filter((p) => p.row < 3).map((p) => <View key={p.id} style={{ position: "absolute", left: 5 + p.col * 28, top: 5 + p.row * 15, width: p.cols * 28 - 3, height: p.rows * 15 - 3, borderRadius: 2, backgroundColor: theme.series[1] }} />)}
  </View>;
}

/** New dashboard from template, share layout, received layout (screens/Templates.dc.html). */
export function TemplatesScreen() {
  const params = useLocalSearchParams<{ share?: string }>();
  const designer = useDesigner();
  const theme = useDesignerTheme();
  const font = useFont();
  const [includeSandbox, setIncludeSandbox] = useState(false);
  const [received, setReceived] = useState<ImportReport | null>(null);
  const [link, setLink] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState(false);
  const data = designer.data;
  if (!data) return <DesignerScreen><TopBar back="Dashboards" onBack={() => router.back()} /><T color={theme.muted} style={{ marginTop: 24 }}>{designer.error ?? "Opening…"}</T></DesignerScreen>;
  const shareTarget = data.snapshot.dashboards.find((d) => d.id === params.share) ?? data.snapshot.dashboards[0];
  const sandboxCount = shareTarget?.modules.filter((m) => m.tier === "sandbox").length ?? 0;

  const create = async (name: string, scope: DashboardScope, modules: readonly ModuleRef[], edit: boolean) => {
    let id = "";
    const saved = await designer.mutate((snapshot, now) => {
      id = moduleId(name, snapshot.dashboards.map((d) => d.id)).replace(/_/g, "-");
      return { ...snapshot, dashboards: [...snapshot.dashboards, { id, name, scope, modules, pinnedInJournal: false, version: 1, updatedAt: now }] };
    });
    if (saved) router.replace(`/designer?id=${id}${edit ? "&edit=1" : ""}` as never);
  };
  const receive = (text: string) => {
    setError(null);
    try { setReceived(importLayout(text, data.capabilities, data.snapshot.preferences.sandboxEnabled)); setPreview(false); }
    catch (failure) { setReceived(null); setError((failure as Error).message); }
  };
  const pick = async () => {
    try { const text = await designer.runtime?.designerFiles?.pickJson(256 * 1024); if (text) receive(text); }
    catch (failure) { setError((failure as Error).message); }
  };
  const file = shareTarget ? exportLayout(shareTarget, includeSandbox) : null;

  return <DesignerScreen>
    <TopBar back="Dashboards" onBack={() => router.back()} />
    <ScreenTitle>New dashboard</ScreenTitle>
    <T size={12.5} color={theme.muted} style={{ marginTop: 4 }}>Templates are layouts plus recipes. They fill in with your own data.</T>
    <Label style={styles.lab}>Start from a template</Label>
    <View style={{ gap: 8 }}>
      {STARTER_TEMPLATES.map((template) => {
        const fit = templateFit(template.modules, data.capabilities, template.asks);
        const ok = !fit.missing.length && !template.asks;
        const measures = [...new Set(template.modules.map((m) => m.recipe?.title.split(" ")[0] ?? ""))].slice(0, 3).join(" · ");
        return <Pressable key={template.id} accessibilityRole="button" accessibilityLabel={`${template.name}. ${fit.text}`} disabled={designer.readOnly || designer.busy}
          onPress={() => void create(template.name, template.scope, template.modules, false)} style={[styles.template, { borderColor: theme.line, backgroundColor: theme.surface }]}>
          <Mini modules={template.modules} />
          <View style={{ flex: 1, gap: 3 }}>
            <T size={14} weight={600}>{template.name}</T>
            <T size={12} color={theme.muted} numberOfLines={1}>{measures} · {template.modules.length} modules</T>
            <T size={11.5} color={ok ? theme.accentPressed : theme.draftText}>{fit.text}</T>
          </View>
        </Pressable>;
      })}
      <Pressable accessibilityRole="button" disabled={designer.readOnly} onPress={() => void create("My dashboard", { range: "P90D" }, [], true)} style={[styles.blank, { borderColor: theme.dashed }]}>
        <T size={13.5} color={theme.inkSoft}>Start blank</T>
      </Pressable>
    </View>

    {shareTarget && file ? <>
      <Label style={styles.lab}>Share this layout</Label>
      <View style={[styles.box, { borderColor: theme.line, backgroundColor: theme.surface }]}>
        <T size={14} weight={600}>{shareTarget.name} · {shareTarget.modules.length} modules</T>
        <T size={12.5} color={theme.inkSoft} style={{ marginTop: 4, marginBottom: 12, lineHeight: 18 }}>Sends the layout and the recipes. Never your sessions, notes or numbers. Sandbox modules go only if you tick them.</T>
        {sandboxCount ? <View style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 36 }}>
          <Switch accessibilityLabel={`Include ${sandboxCount} experimental module`} value={includeSandbox} onValueChange={setIncludeSandbox} trackColor={{ true: theme.accent, false: theme.line }} thumbColor={theme.surface} />
          <T size={13}>Include {sandboxCount} experimental module{sandboxCount > 1 ? "s" : ""} (code)</T>
        </View> : null}
        <View style={{ flexDirection: "row", gap: 6, marginTop: 10 }}>
          <Btn kind="ground" label="Share link" style={{ flex: 1 }} onPress={() => void Share.share({ message: layoutLink(file) })} />
          <Btn kind="ground" label="Export .json" style={{ flex: 1 }} disabled={!designer.runtime?.designerFiles} onPress={() => void designer.runtime?.designerFiles?.shareJson(`${shareTarget.id}.layout.json`, JSON.stringify(file, null, 2), "Export dashboard layout").catch((failure: Error) => setError(failure.message))} />
        </View>
      </View>
    </> : null}

    <Label style={styles.lab}>Received</Label>
    {!received ? <View style={[styles.box, { borderColor: theme.line, backgroundColor: theme.surface }]}>
      <T size={12.5} color={theme.inkSoft} style={{ lineHeight: 18 }}>Open a layout someone shared: choose the .json file or paste the link.</T>
      <TextInput accessibilityLabel="Paste a layout link" placeholder="trainingnotes://layout?json=…" placeholderTextColor={theme.muted} value={link} onChangeText={setLink} style={[styles.input, font(400), { borderColor: theme.line, color: theme.ink, backgroundColor: theme.ground }]} />
      <View style={{ flexDirection: "row", gap: 6, marginTop: 10 }}>
        <Btn kind="ground" label="Choose file" style={{ flex: 1 }} disabled={!designer.runtime?.designerFiles} onPress={() => void pick()} />
        <Btn kind="primary" label="Open link" style={{ flex: 1.4 }} disabled={!link.trim()} onPress={() => receive(link)} />
      </View>
    </View> : <View style={[styles.box, { borderColor: theme.line, backgroundColor: theme.surface }]}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline" }}><T size={14} weight={600}>{received.name}</T><T size={12} color={theme.muted}>{received.modules.length} modules</T></View>
      <T size={12.5} color={theme.inkSoft} style={{ marginTop: 6, lineHeight: 18 }}>{received.summary}.{received.needs.length ? " Those stay as placeholders with “Connect a device”." : ""}</T>
      {preview ? <View style={{ marginTop: 8 }}>{received.modules.map((module) => <T key={module.id} size={12} color={theme.inkMid}>· {module.recipe?.title ?? module.sandbox?.title} — {module.recipe ? `${MEASURE_LABELS[module.recipe.measure.fn]}, ${module.recipe.visual.type}, ${module.size}` : "experimental"}</T>)}
        <T size={11.5} color={theme.muted} style={{ marginTop: 4 }}>{sportLabel(received.scope.sport)} · {rangeLabel(received.scope.range).toLowerCase()}</T>
        {received.rejected.map((item) => <T key={item.id} size={11.5} color={theme.error}>{item.id}: {item.reason}</T>)}</View> : null}
      <View style={{ flexDirection: "row", gap: 6, marginTop: 10 }}>
        <Btn kind="ground" label={preview ? "Hide" : "Preview"} style={{ flex: 1 }} onPress={() => setPreview(!preview)} />
        <Btn kind="primary" label="Add to Library" style={{ flex: 1.4 }} disabled={designer.readOnly || !received.modules.length} onPress={() => void create(received.name, received.scope, received.modules, false)} />
      </View>
    </View>}
    {error || designer.error ? <T size={12.5} color={theme.error} style={{ marginTop: 8 }}>{error ?? designer.error}</T> : null}
  </DesignerScreen>;
}

const styles = StyleSheet.create({
  lab: { marginTop: 18, marginBottom: 8 },
  template: { flexDirection: "row", gap: 12, alignItems: "center", padding: 10, borderRadius: 12, borderWidth: 1 },
  mini: { width: 64, height: 64, borderRadius: 8, overflow: "hidden" },
  blank: { height: 48, borderWidth: 1.5, borderStyle: "dashed", borderRadius: 12, alignItems: "center", justifyContent: "center" },
  box: { padding: 14, borderRadius: 12, borderWidth: 1 },
  input: { marginTop: 10, height: 44, borderWidth: 1, borderRadius: 9, paddingHorizontal: 10, fontSize: 13 },
});
