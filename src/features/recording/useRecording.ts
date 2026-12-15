import { useEffect, useRef, useState } from 'react';
import type { RecordingPort, RecordingState } from '../../contracts/recording';
import type { SensorPort, SensorSnapshot } from '../../contracts/sensors';
import { readableError } from '../../presentation/dateFields';

/** UI polling never starts, stops or owns the recorder's lifetime. */
export function useRecording(service: RecordingPort, sensors?: SensorPort) {
  const [state, setState] = useState<RecordingState | null>(null);
  const [loading, setLoading] = useState(true);
  const [now, setNow] = useState(() => Date.now());
  const [snapshot, setSnapshot] = useState<SensorSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const mounted = useRef(false);
  const inFlight = useRef(false);
  const generation = useRef(0);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    mounted.current = true;
    async function poll() {
      if (!inFlight.current) {
        const request = generation.current;
        try {
          const next = await service.get();
          if (active && request === generation.current) {
            setState(next); setLoading(false); setNow(Date.now()); setSnapshot(sensors?.snapshot() ?? null); setReadError(null);
          }
        } catch (failure) { if (active && request === generation.current) { setReadError(readableError(failure)); setLoading(false); } }
      }
      if (active) timer = setTimeout(() => void poll(), 1000);
    }
    void poll();
    return () => { active = false; mounted.current = false; clearTimeout(timer); generation.current += 1; };
  }, [service, sensors]);

  async function run(action: () => Promise<void>) {
    if (inFlight.current || !mounted.current) return;
    inFlight.current = true; generation.current += 1; setBusy(true); setError(null);
    try {
      await action();
      const next = await service.get();
      if (mounted.current) { setState(next); setNow(Date.now()); setLoading(false); setSnapshot(sensors?.snapshot() ?? null); setReadError(null); }
    } catch (failure) { if (mounted.current) setError(readableError(failure)); }
    finally { inFlight.current = false; if (mounted.current) setBusy(false); }
  }
  return { state, loading, now, snapshot, error: error ?? readError, readError, busy, run };
}
