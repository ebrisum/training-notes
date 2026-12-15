import { useCallback, useEffect, useRef, useState } from "react";
import type { KnownSensor, SensorDevice, SensorPort, SensorSnapshot } from "../../contracts/sensors";
import { readableError } from "../../presentation/dateFields";

export type SensorsState = {
  known: readonly KnownSensor[];
  nearby: readonly SensorDevice[];
  snapshot: SensorSnapshot | null;
  connecting: string | null;
  searching: boolean;
  /** True while remembered auto-connect devices are being reconnected. */
  reconnecting: boolean;
  error: string | null;
};

/** Keeps a Bluetooth scan running while the screen is open and reconnects remembered devices once. */
export function useSensors(service: SensorPort | undefined, { scanWhileOpen = true }: { scanWhileOpen?: boolean } = {}) {
  const [state, setState] = useState<SensorsState>({ known: [], nearby: [], snapshot: null, connecting: null, searching: false, reconnecting: false, error: null });
  const mounted = useRef(true);
  const patch = useCallback((next: Partial<SensorsState>) => { if (mounted.current) setState((current) => ({ ...current, ...next })); }, []);
  const refreshKnown = useCallback(async () => {
    if (!service?.registry) return;
    try { patch({ known: await service.registry.known() }); } catch (failure) { patch({ error: readableError(failure) }); }
  }, [patch, service]);

  useEffect(() => {
    mounted.current = true;
    if (!service) return () => { mounted.current = false; };
    const read = () => { try { patch({ snapshot: service.snapshot() }); } catch { /* keep last snapshot */ } };
    read();
    const timer = setInterval(() => { read(); }, 1000);
    let stopped = false;
    void (async () => {
      await refreshKnown();
      patch({ reconnecting: true });
      try { if (service.registry) await service.registry.reconnectKnown(); } catch { /* remembered devices stay "Not nearby" */ }
      patch({ reconnecting: false });
      await refreshKnown();
      read();
      while (scanWhileOpen && !stopped && mounted.current) {
        patch({ searching: true });
        try { const found = await service.scan(); patch({ nearby: found, error: null }); }
        catch (failure) { patch({ error: readableError(failure), searching: false }); break; }
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
      patch({ searching: false });
    })();
    return () => { stopped = true; mounted.current = false; clearInterval(timer); };
  }, [patch, refreshKnown, scanWhileOpen, service]);

  const act = useCallback(async (id: string, action: () => Promise<void>) => {
    patch({ connecting: id, error: null });
    try { await action(); } catch (failure) { patch({ error: readableError(failure) }); }
    finally { await refreshKnown(); if (service) patch({ snapshot: service.snapshot() }); patch({ connecting: null }); }
  }, [patch, refreshKnown, service]);

  return {
    ...state,
    connect: (id: string) => service ? act(id, () => service.connect(id)) : Promise.resolve(),
    disconnect: (id: string) => service ? act(id, () => service.disconnect(id)) : Promise.resolve(),
    setAutoConnect: (id: string, value: boolean) => service?.registry ? act(id, () => service.registry!.setAutoConnect(id, value)) : Promise.resolve(),
    forget: (id: string) => service?.registry ? act(id, () => service.registry!.forget(id)) : Promise.resolve(),
  };
}
