import { useCallback, useMemo, useRef, useState } from "react";
import { useFocusEffect } from "expo-router";
import type { Capability, DashboardScope, DesignerMode, DesignerSnapshot, EngineSession, ModuleRef, ModuleState } from "../../contracts/designer";
import { ModuleCache } from "../../domain/designer";
import { useApp, type AppRuntime } from "../../presentation";
import { readableError } from "../../presentation/dateFields";

const cache = new ModuleCache();

export function localToday(timeZone: string): string {
  try { return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()); }
  catch { return new Date().toISOString().slice(0, 10); }
}

export interface DesignerData {
  readonly snapshot: DesignerSnapshot;
  readonly capabilities: readonly Capability[];
  readonly sessions: readonly EngineSession[];
  readonly today: string;
  readonly dataVersion: string;
  readonly mode: DesignerMode;
}

/** Loads the designer file + local sessions on focus. Mutations save a new revision. */
export function useDesigner() {
  const app = useApp();
  const runtime: AppRuntime | null = app.state.status === "ready" ? app.state.runtime : null;
  const [data, setData] = useState<DesignerData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const focused = useRef(false);

  const load = useCallback(async () => {
    if (!runtime) return;
    try {
      const [mode, snapshot, capabilities, sessions] = await Promise.all([runtime.designer.mode(), runtime.designer.load(), runtime.designer.capabilities(), runtime.designer.sessions()]);
      const dataVersion = `${mode}:${sessions.length}:${sessions.map((s) => s.id).join(",").length}:${sessions.reduce((max, s) => (s.startedAt > max ? s.startedAt : max), "")}`;
      if (focused.current) { setData({ snapshot, capabilities, sessions, today: localToday(runtime.timeZone), dataVersion, mode }); setError(null); }
    } catch (failure) { if (focused.current) setError(readableError(failure)); }
  }, [runtime]);

  useFocusEffect(useCallback(() => {
    focused.current = true;
    void load();
    return () => { focused.current = false; };
  }, [load]));

  /** Apply a pure change and save it. Returns the saved snapshot, or null on failure. */
  const mutate = useCallback(async (change: (snapshot: DesignerSnapshot, now: string) => DesignerSnapshot): Promise<DesignerSnapshot | null> => {
    if (!runtime || !data) return null;
    setBusy(true);
    try {
      const latest = await runtime.designer.load();
      const saved = await runtime.designer.save(change(latest, new Date().toISOString()));
      const capabilities = await runtime.designer.capabilities();
      if (focused.current) { setData((current) => current ? { ...current, snapshot: saved, capabilities } : current); setError(null); }
      return saved;
    } catch (failure) {
      if (focused.current) setError(readableError(failure));
      return null;
    } finally { if (focused.current) setBusy(false); }
  }, [runtime, data]);

  /** Switch between the athlete's own journal and the labelled sample journal. */
  const setMode = useCallback(async (mode: DesignerMode) => {
    if (!runtime) return;
    setBusy(true);
    try { await runtime.designer.setMode(mode); await load(); }
    catch (failure) { if (focused.current) setError(readableError(failure)); }
    finally { if (focused.current) setBusy(false); }
  }, [runtime, load]);

  const stateOf = useCallback((module: ModuleRef, scope: DashboardScope): ModuleState | undefined => {
    if (!data) return undefined;
    if (module.tier === "sandbox") return { kind: "ready", subtitle: module.sandbox?.dataset ?? "", caveat: "", data: { shape: "unsupported", reason: "" } };
    return cache.get({ module, scope, capabilities: data.capabilities, sessions: data.sessions, today: data.today }, data.dataVersion);
  }, [data]);

  return useMemo(() => ({ runtime, data, error, busy, reload: load, mutate, stateOf, setMode, sample: data?.mode === "sample", readOnly: data?.mode === "sample" ? false : runtime?.synthetic ?? true, appStatus: app.state.status }), [runtime, data, error, busy, load, mutate, setMode, stateOf, app.state.status]);
}
