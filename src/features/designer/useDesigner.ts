import { useCallback, useMemo, useRef, useState } from "react";
import { useFocusEffect } from "expo-router";
import type { Capability, DashboardScope, DesignerDevice, DesignerMode, DesignerSnapshot, EngineSession, ModuleRef, ModuleState } from "../../contracts/designer";
import { RevisionConflictError } from "../../contracts";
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
  readonly device: DesignerDevice;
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
      const [device, snapshot, capabilities, sessions] = await Promise.all([runtime.designer.device(), runtime.designer.load(), runtime.designer.capabilities(), runtime.designer.sessions()]);
      const mode = device.mode;
      const dataVersion = `${mode}:${sessions.length}:${sessions.map((s) => s.id).join(",").length}:${sessions.reduce((max, s) => (s.startedAt > max ? s.startedAt : max), "")}`;
      if (focused.current) { setData({ snapshot, capabilities, sessions, today: localToday(runtime.timeZone), dataVersion, mode, device }); setError(null); }
    } catch (failure) { if (focused.current) setError(readableError(failure)); }
  }, [runtime]);

  useFocusEffect(useCallback(() => {
    focused.current = true;
    void load();
    return () => { focused.current = false; };
  }, [load]));

  /**
   * Apply a pure change to the latest saved file and save it. Returns the saved snapshot, or null on failure.
   * If something else saved in between (an imported draft, another screen), the change is applied
   * again to the newer file instead of failing with "configuration changed".
   */
  const mutate = useCallback(async (change: (snapshot: DesignerSnapshot, now: string) => DesignerSnapshot): Promise<DesignerSnapshot | null> => {
    if (!runtime || !data) return null;
    setBusy(true);
    try {
      let saved: DesignerSnapshot | null = null;
      for (let attempt = 0; !saved; attempt += 1) {
        const latest = await runtime.designer.load();
        try { saved = await runtime.designer.save(change(latest, new Date().toISOString())); }
        catch (failure) { if (!(failure instanceof RevisionConflictError) || attempt >= 2) throw failure; }
      }
      const capabilities = await runtime.designer.capabilities();
      if (focused.current) { setData((current) => current ? { ...current, snapshot: saved, capabilities } : current); setError(null); }
      return saved;
    } catch (failure) {
      if (focused.current) setError(readableError(failure));
      return null;
    } finally { if (focused.current) setBusy(false); }
  }, [runtime, data]);

  /** Device-level changes (pairing). Reloads afterwards. */
  const withDevice = useCallback(async <T,>(action: (port: AppRuntime["designer"]) => Promise<T>): Promise<T | null> => {
    if (!runtime) return null;
    setBusy(true);
    try { const result = await action(runtime.designer); await load(); return result; }
    catch (failure) { if (focused.current) setError(readableError(failure)); return null; }
    finally { if (focused.current) setBusy(false); }
  }, [runtime, load]);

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

  return useMemo(() => ({ runtime, data, error, busy, reload: load, mutate, withDevice, stateOf, setMode, sample: data?.mode === "sample", readOnly: data?.mode === "sample" ? false : runtime?.synthetic ?? true, appStatus: app.state.status }), [runtime, data, error, busy, load, mutate, withDevice, setMode, stateOf, app.state.status]);
}
