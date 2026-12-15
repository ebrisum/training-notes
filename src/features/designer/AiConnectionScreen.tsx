import React, { useEffect, useState } from "react";
import { getRandomBytes } from "expo-crypto";
import { Alert, Pressable, Share, StyleSheet, Switch, TextInput, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import type { AiAccess, DesignerSnapshot } from "../../contracts/designer";
import { ACCESS_LABELS, AI_APPS, accessAfterDisconnect, activityToday, aiAppShareText, connectionStatus, DEFAULT_AI_ACCESS, formatPairingCode, makePairingCode, pairingExpired, pairingSecondsLeft, type AiApp } from "../../domain/aiConnection";
import { useDesignerTheme } from "../../design-system";
import { aiContextFile, logActivity, openDraftFile, proposeLayout, proposeModule, revokeClient, sampleProposalFile, signExchange, verifyExchange, waitingDrafts, type OpenedDraftFile } from "../../domain/designer";
import { draftTitle } from "./DraftReviewScreen";
import { Btn, Card, DesignerScreen, Label, ScreenTitle, Segmented, Sparkle, T, TopBar, useFont, SampleBanner } from "./ui";
import { useDesigner } from "./useDesigner";

const newId = () => `d_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
/** Keep the id the companion gave the draft, so the AI can refer to it later; fall back to a fresh one. */
const uniqueId = (snapshot: DesignerSnapshot, wanted?: string) => (wanted && !snapshot.drafts.some((draft) => draft.id === wanted) ? wanted : newId());
const freshCode = () => makePairingCode(getRandomBytes(6), new Date().toISOString());
const clock = (at: string) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** Settings › AI connection (SPEC §9): status, add an app, pairing code, access, activity, disconnect; plus the file exchange with the desktop companion. */
export function AiConnectionScreen() {
  const params = useLocalSearchParams<{ ask?: string }>();
  const designer = useDesigner();
  const theme = useDesignerTheme();
  const font = useFont();
  const [paste, setPaste] = useState("");
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [showKey, setShowKey] = useState(false);
  const [code, setCode] = useState(freshCode);
  const [tick, setTick] = useState(() => new Date().toISOString());
  const [showDrafts, setShowDrafts] = useState(false);
  const [allActivity, setAllActivity] = useState(false);
  const [test, setTest] = useState<string | null>(null);
  // The code is valid 10 minutes; a new one replaces it on expiry (and every time the screen opens).
  useEffect(() => {
    const timer = setInterval(() => {
      const at = new Date().toISOString();
      setTick(at);
      setCode((current) => (pairingExpired(current, at) ? freshCode() : current));
    }, 1000);
    return () => clearInterval(timer);
  }, []);
  const data = designer.data;
  if (!data) return <DesignerScreen><TopBar back="Back" onBack={() => router.back()} /><T color={theme.muted} style={{ marginTop: 24 }}>{designer.error ?? "Opening…"}</T></DesignerScreen>;
  const { snapshot, device } = data;
  const pairing = device.pairing;
  const now = tick;
  const drafts = waitingDrafts(snapshot, now);
  const askFor = snapshot.dashboards.find((d) => d.id === params.ask);

  const receive = async (text: string) => {
    setMessage(null);
    let outcome = "";
    let error = false;
    let draftId: string | null = null;
    // Pairing, protocol, signature and age are checked before anything is read from the file.
    let opened: OpenedDraftFile;
    try { opened = openDraftFile(text, pairing?.key ?? null, new Date().toISOString()); }
    catch (failure) { setMessage({ text: (failure as Error).message, error: true }); return; }
    if (!(await designer.withDevice((port) => port.markImported(opened.fileId)))) {
      setMessage({ text: "This draft file was imported before. Ask your AI for a new proposal if you need it again.", error: true });
      return;
    }
    const saved = await designer.mutate((s, at) => {
      const file = opened.file;
      let next: DesignerSnapshot = s;
      if (file.kind === "request") {
        const draft = s.drafts.find((d) => d.id === file.draftId);
        if (!draft) throw new Error("That request is for a draft that is no longer waiting.");
        outcome = `${file.source} asks for aggregate numbers on “${draftTitle(draft)}”. Answer on the draft.`;
        draftId = draft.id;
        return logActivity({ ...s, drafts: s.drafts.map((d) => d.id === draft.id ? { ...d, pendingRequest: { tool: "preview_stats", reason: file.reason } } : d) }, { at, client: file.source, tool: "preview_stats", level: 1, outcome: "asked" });
      }
      const result = file.kind === "layout" ? proposeLayout(s, file.dashboardId, file.ops, file.source, at, uniqueId(s, file.id))
        : proposeModule(s, file.input, data.capabilities, at, uniqueId(s, file.id), s.preferences.sandboxEnabled);
      next = logActivity(result.snapshot, { at, client: file.kind === "layout" ? file.source : file.input.source, tool: file.kind === "layout" ? "propose_layout" : "propose_module", level: 0, outcome: result.validation.ok ? "draft" : "denied", detail: result.validation.ok ? "Landed as a draft" : `${result.validation.code}: ${result.validation.message}` });
      if (!result.validation.ok) { error = true; outcome = `Not accepted: ${result.validation.message} (${result.validation.code}). Your AI can fix and resend it.`; }
      else { outcome = "Draft received. Review it before it goes on a dashboard."; draftId = result.draftId; }
      return next;
    });
    if (saved) { setMessage({ text: outcome, error }); setPaste(""); if (draftId && !error) router.push(`/designer-draft?draft=${draftId}` as never); }
  };
  const importFile = async () => {
    try { const text = await designer.runtime?.designerFiles?.pickJson(256 * 1024); if (text) await receive(text); }
    catch (failure) { setMessage({ text: (failure as Error).message, error: true }); }
  };
  const shareContext = async () => {
    if (!pairing) { setMessage({ text: "Pair with your computer first, so the companion can tell this file came from your phone.", error: true }); return; }
    const file = signExchange(aiContextFile(snapshot, data.capabilities, now, designer.runtime?.designer.appVersion), pairing.key);
    try { await designer.runtime?.designerFiles?.shareJson("training-notes-ai-context.json", JSON.stringify(file, null, 2), "Share metric list with your AI"); }
    catch (failure) { setMessage({ text: (failure as Error).message, error: true }); }
  };
  const prompt = askFor ? `Using the Training Notes MCP tools, look at my available metrics (get_capabilities) and my dashboard "${askFor.name}" (list_dashboards, id ${askFor.id}). Then propose_module for: <describe what you want to see>. Place it relative to an existing module. Do not set colours or fonts.` : "";

  const access: AiAccess = snapshot.preferences.aiAccess ?? DEFAULT_AI_ACCESS;
  const status = connectionStatus(snapshot.activity, snapshot.grants, access, !!pairing, now);
  const today = activityToday(snapshot.activity, now);
  const log = allActivity ? [...snapshot.activity].reverse().slice(0, 200) : today.slice(0, 5);
  const setAccess = (patch: Partial<AiAccess>) => void designer.mutate((s) => ({ ...s, preferences: { ...s.preferences, aiAccess: { ...(s.preferences.aiAccess ?? DEFAULT_AI_ACCESS), ...patch } } }));
  const runTest = () => {
    if (!pairing) { setTest("Not paired yet. Pair with your computer first."); return; }
    const started = Date.now();
    const ping = signExchange({ kind: "ping", at: new Date().toISOString() }, pairing.key);
    const check = verifyExchange(ping, pairing.key);
    setTest(check === "valid" ? `Round trip OK · ${Date.now() - started} ms · key ${pairing.keyId}` : `Round trip failed (${check}).`);
  };
  const addApp = (app: AiApp) => void Share.share({ message: aiAppShareText(app, code.code) });
  const disconnectAll = () => Alert.alert("Disconnect all AI apps?", "Removes pairings and standing permissions. Installed modules stay.", [
    { text: "Cancel", style: "cancel" },
    { text: "Disconnect", style: "destructive", onPress: () => void (async () => {
      await designer.withDevice((port) => port.unpair());
      await designer.mutate((s, at) => logActivity({ ...s, grants: [], preferences: { ...s.preferences, aiAccess: accessAfterDisconnect(s.preferences.aiAccess ?? DEFAULT_AI_ACCESS) } }, { at, client: "You", tool: "disconnect_all", level: 0, outcome: "denied", detail: "Pairings and standing permissions removed" }));
      setShowKey(false);
      setCode(freshCode());
    })() },
  ]);

  return <DesignerScreen>
    <TopBar back="Back" onBack={() => router.back()} right={<T size={12} color={theme.muted}>via MCP</T>} />
    <ScreenTitle>AI connection</ScreenTitle>
    <T size={13} color={theme.muted} style={{ marginTop: 4, lineHeight: 18 }}>Your AI reads your metric list and dashboard layouts. Everything it proposes waits here until you tap Add.</T>
    {designer.sample ? <SampleBanner /> : null}

    {askFor ? <View style={[styles.box, { borderColor: theme.draftBorder, backgroundColor: theme.draftBg, borderStyle: "dashed", borderWidth: 1.5 }]}>
      <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}><Sparkle color={theme.draftIcon} /><T size={14} weight={600}>Ask your AI for {askFor.name}</T></View>
      <T size={12.5} color={theme.inkSoft} style={{ marginTop: 6, lineHeight: 18 }}>{prompt}</T>
      <Btn label="Share prompt" style={{ marginTop: 10 }} onPress={() => void Share.share({ message: prompt })} />
    </View> : null}

    {/* 1. Status */}
    <Card style={[styles.box, { marginTop: 16 }]}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <View style={[styles.dot, { backgroundColor: status.connected ? theme.accent : theme.line }]} />
        <T size={14} weight={600} style={{ flex: 1 }}>{status.connected ? `${status.app ?? "Computer"}${pairing ? ` · key ${pairing.keyId}` : ""}` : "No AI app connected"}</T>
      </View>
      <T size={12} color={theme.muted} style={{ marginTop: 4 }}>Last request {status.lastRequestAt ? clock(status.lastRequestAt) : "—"} · {status.requestsToday} today · {status.level}</T>
      <View style={{ flexDirection: "row", gap: 6, marginTop: 10 }}>
        <Btn label={`Drafts waiting (${drafts.length})`} style={{ flex: 1 }} onPress={() => setShowDrafts(!showDrafts)} />
        <Btn label="Test" style={{ width: 80 }} onPress={runTest} />
      </View>
      {test ? <T size={12} color={test.startsWith("Round trip OK") ? theme.accent : theme.error} style={{ marginTop: 8 }}>{test}</T> : null}
    </Card>
    {showDrafts || params.ask ? <>
      <Label style={styles.lab}>Drafts waiting · {drafts.length} of 3 per dashboard</Label>
      {!drafts.length ? <T size={13} color={theme.muted}>No drafts. When your AI proposes a module, it lands here.</T> : null}
      {drafts.map((draft) => <Pressable key={draft.id} accessibilityRole="button" onPress={() => router.push(`/designer-draft?draft=${draft.id}` as never)} style={[styles.row, { borderColor: theme.divider }]}>
        <View style={{ flex: 1 }}>
          <T size={13.5} weight={600}>{draftTitle(draft)}</T>
          <T size={11.5} color={theme.muted}>From {draft.source} · for {snapshot.dashboards.find((d) => d.id === draft.dashboardId)?.name ?? "a removed dashboard"} · expires {new Date(draft.expiresAt).toLocaleDateString()}{draft.pendingRequest ? " · asks for more" : ""}</T>
        </View>
        <T size={13} weight={600} color={theme.accent}>Review</T>
      </Pressable>)}
    </> : null}

    {/* 2. Add an AI app */}
    <Label style={styles.lab}>Add an AI app</Label>
    <T size={12} color={theme.muted} style={{ marginBottom: 4 }}>Setup happens on your computer.</T>
    {AI_APPS.map((app) => <View key={app.id} style={[styles.row, { borderColor: theme.divider }]}>
      <View style={{ flex: 1 }}><T size={13.5}>{app.name}</T>{app.note ? <T size={11.5} color={theme.muted}>{app.note}</T> : null}</View>
      <Btn label={app.actionLabel} height={36} onPress={() => addApp(app)} />
    </View>)}

    {/* 3. Pairing code */}
    <Label style={styles.lab}>Pairing code</Label>
    <Card style={styles.box}>
      <T size={30} weight={600} selectable accessibilityLabel={`Pairing code ${code.code.split("").join(" ")}`} style={{ letterSpacing: 4, textAlign: "center" }}>{formatPairingCode(code.code)}</T>
      <T size={12} color={theme.muted} style={{ textAlign: "center", marginTop: 4 }}>Valid {Math.floor(pairingSecondsLeft(code, now) / 60)}:{String(pairingSecondsLeft(code, now) % 60).padStart(2, "0")} · type it on the connect page</T>
      <T size={11.5} color={theme.muted} style={{ marginTop: 8, lineHeight: 16 }}>Pairing over the network is not available yet: until then the server on your computer returns drafts as JSON, and you paste or import them below.</T>
    </Card>
    {pairing ? <View style={[styles.box, { borderWidth: 1, borderColor: theme.line, backgroundColor: theme.surface }]}>
      <T size={13.5} weight={600}>Paired · fingerprint {pairing.keyId}</T>
      <T size={12} color={theme.muted} style={{ marginTop: 2, lineHeight: 17 }}>Since {new Date(pairing.createdAt).toLocaleDateString()}. Only drafts signed with this key are imported. The companion shows the same fingerprint.</T>
      {showKey ? <T size={13} weight={600} selectable style={{ marginTop: 8, letterSpacing: 0.5 }} accessibilityLabel={`Pairing key ${pairing.key}`}>{pairing.key}</T> : null}
      <View style={{ flexDirection: "row", gap: 6, marginTop: 10 }}>
        <Btn label={showKey ? "Hide key" : "Show key"} style={{ flex: 1 }} onPress={() => setShowKey(!showKey)} />
        <Btn label="Copy key" style={{ flex: 1 }} onPress={() => void Share.share({ message: pairing.key })} />
      </View>
    </View> : <View style={[styles.box, { borderWidth: 1, borderColor: theme.line, backgroundColor: theme.surface }]}>
      <T size={13.5} weight={600}>Companion key (file exchange)</T>
      <T size={12} color={theme.muted} style={{ marginTop: 4, lineHeight: 17 }}>On your computer run{"\n"}npm run mcp:designer -- pair --folder &lt;your synced folder&gt;{"\n"}and paste the key this phone shows.</T>
      <Btn testID="designer-pair" kind="primary" label="Pair with computer" style={{ marginTop: 10 }} disabled={designer.busy} onPress={() => void designer.withDevice((port) => port.pair()).then((made) => { if (made) setShowKey(true); })} />
    </View>}

    {/* 4. What an AI may see */}
    <Label style={styles.lab}>What an AI may see</Label>
    <View style={[styles.row, { borderColor: theme.divider }]}><T size={13.5} style={{ flex: 1 }}>Metrics, units, dashboards</T><T size={12.5} color={theme.muted}>Always</T></View>
    <View style={[styles.accessRow, { borderColor: theme.divider }]}>
      <T size={13.5}>Totals and averages</T>
      <Segmented height={34} value={access.totals} onChange={(totals) => setAccess({ totals })} options={(["ask", "always", "never"] as const).map((key) => ({ key, label: ACCESS_LABELS[key]! }))} />
    </View>
    <View style={[styles.accessRow, { borderColor: theme.divider }]}>
      <T size={13.5}>Sessions and streams</T>
      <Segmented height={34} value={access.sessions} onChange={(sessions) => setAccess({ sessions })} options={(["ask", "never"] as const).map((key) => ({ key, label: ACCESS_LABELS[key]! }))} />
    </View>
    <View style={[styles.accessRow, { borderColor: theme.divider }]}>
      <T size={13.5}>Notes</T>
      <Segmented height={34} value={access.notes} onChange={(notes) => setAccess({ notes })} options={(["ask", "never"] as const).map((key) => ({ key, label: ACCESS_LABELS[key]! }))} />
    </View>
    {snapshot.grants.map((grant) => <View key={grant.client} style={[styles.row, { borderColor: theme.divider }]}>
      <View style={{ flex: 1 }}><T size={13.5}>{grant.client}</T><T size={11.5} color={theme.muted}>Always allowed: totals and averages</T></View>
      <Btn kind="danger" label="Revoke" onPress={() => void designer.mutate((s, at) => logActivity(revokeClient(s, grant.client), { at, client: grant.client, tool: "revoke", level: 0, outcome: "denied", detail: "Standing permission removed; installed modules stay" }))} />
    </View>)}

    {/* 5. Activity */}
    <View style={[styles.labRow, styles.lab]}>
      <Label>{allActivity ? "All activity" : "Activity today"}</Label>
      {snapshot.activity.length ? <Pressable accessibilityRole="button" onPress={() => setAllActivity(!allActivity)}><T size={12.5} weight={600} color={theme.accent}>{allActivity ? "Today" : "All"}</T></Pressable> : null}
    </View>
    {!log.length ? <T size={13} color={theme.muted}>{allActivity ? "Every call your AI makes is logged here." : "No requests today."}</T> : null}
    {log.map((entry, index) => <View key={`${entry.at}${index}`} style={[styles.activity, { borderColor: theme.divider }]}>
      <T size={11.5} color={theme.muted} style={{ width: allActivity ? 86 : 48 }}>{allActivity ? new Date(entry.at).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : clock(entry.at)}</T>
      <View style={{ flex: 1 }}><T size={12.5}>{entry.tool} · {entry.outcome}</T><T size={11.5} color={theme.muted}>{entry.client}{entry.detail ? ` · ${entry.detail}` : ""}</T></View>
    </View>)}

    <Label style={styles.lab}>Exchange with the desktop companion</Label>
    <T size={12.5} color={theme.inkSoft} style={{ lineHeight: 18 }}>Save the metric list to iCloud Drive › TrainingNotes so the MCP server on your computer can read it. Drafts it writes to the drafts folder are imported here and checked on this phone.</T>
    <View style={{ flexDirection: "row", gap: 6, marginTop: 10 }}>
      <Btn label="Share metric list" style={{ flex: 1 }} disabled={!designer.runtime?.designerFiles || !pairing} onPress={() => void shareContext()} />
      <Btn label="Import draft file" style={{ flex: 1 }} disabled={!designer.runtime?.designerFiles || designer.readOnly || !pairing} onPress={() => void importFile()} />
    </View>
    {designer.sample && pairing ? <Btn testID="designer-sample-proposal" label="Receive a sample proposal" style={{ marginTop: 6 }} disabled={designer.busy} onPress={() => void receive(sampleProposalFile(snapshot, pairing.key, new Date().toISOString(), newId()))} /> : null}
    <TextInput accessibilityLabel="Paste a draft" placeholder="…or paste a draft (trainingnotes.draft/1)" placeholderTextColor={theme.muted} multiline value={paste} onChangeText={setPaste} style={[styles.paste, font(400), { borderColor: theme.line, backgroundColor: theme.surface, color: theme.ink }]} />
    <Btn kind="primary" label="Check pasted draft" style={{ marginTop: 6 }} disabled={!paste.trim() || designer.readOnly || designer.busy} onPress={() => void receive(paste).catch((failure: Error) => setMessage({ text: failure.message, error: true }))} />
    {message ? <T size={12.5} color={message.error ? theme.error : theme.accent} style={{ marginTop: 8 }}>{message.text}</T> : null}
    {designer.error ? <T size={12.5} color={theme.error} style={{ marginTop: 8 }}>{designer.error}</T> : null}

    <Label style={styles.lab}>Preferences</Label>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 10 }}>
      <View style={{ flex: 1 }}><T size={13.5}>Use sample data</T><T size={11.5} color={theme.muted}>Your AI sees the sample metric list and dashboards instead of yours. Handy for a first test.</T></View>
      <Switch accessibilityLabel="Use sample data" value={designer.sample} disabled={designer.busy} trackColor={{ true: theme.accent, false: theme.line }} thumbColor={theme.surface} onValueChange={(on) => void designer.setMode(on ? "sample" : "personal")} />
    </View>
    <View style={[styles.row, { borderColor: theme.divider }]}>
      <View style={{ flex: 1 }}><T size={13.5}>Experimental modules (sandbox)</T><T size={11.5} color={theme.muted}>AI drafts with their own drawing code, sealed off. Off by default.</T></View>
      <Switch accessibilityLabel="Experimental modules" value={snapshot.preferences.sandboxEnabled} disabled={designer.readOnly || designer.busy} trackColor={{ true: theme.accent, false: theme.line }} thumbColor={theme.surface}
        onValueChange={(enabled) => void designer.mutate((s) => ({ ...s, preferences: { ...s.preferences, sandboxEnabled: enabled } }))} />
    </View>

    {/* 6. Disconnect */}
    <Btn kind="danger" label="Disconnect all AI apps" style={{ marginTop: 24, marginBottom: 12 }} disabled={designer.busy || designer.readOnly} onPress={disconnectAll} />
  </DesignerScreen>;
}

const styles = StyleSheet.create({
  lab: { marginTop: 20, marginBottom: 8 },
  box: { marginTop: 8, padding: 14, borderRadius: 12 },
  row: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 52, paddingVertical: 8, borderTopWidth: 1 },
  activity: { flexDirection: "row", gap: 8, paddingVertical: 6, borderTopWidth: 1 },
  accessRow: { gap: 8, paddingVertical: 10, borderTopWidth: 1 },
  labRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  dot: { width: 8, height: 8, borderRadius: 4 },
  paste: { marginTop: 10, minHeight: 80, borderWidth: 1, borderRadius: 10, padding: 10, fontSize: 12.5, textAlignVertical: "top" },
});
