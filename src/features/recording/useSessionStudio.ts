import { useEffect, useState } from 'react';
import type { SessionField, SessionStudioPort, SessionStudioView } from '../../contracts/sessionStudio';
import { readableError } from '../../presentation/dateFields';
export const fallbackLiveFields: readonly SessionField[] = ['elapsed', 'power', 'heartRate', 'cadence', 'speed', 'distance', 'laps'];
export function useSessionStudio(service?: SessionStudioPort) {
  const [view, setView] = useState<SessionStudioView | null>(null); const [error, setError] = useState<string | null>(null); const [attempt, setAttempt] = useState(0);
  useEffect(() => { let active = true; if (service) void service.getSetup().then(next => { if (active) { setView(next); setError(null); } }).catch(failure => { if (active) setError(readableError(failure)); }); return () => { active = false; }; }, [service, attempt]);
  return { view, error, retry: () => setAttempt(value => value + 1), fields: view?.liveFields ?? fallbackLiveFields, fieldsSaved: (fields: readonly SessionField[]) => setView(current => current ? { ...current, liveFields: fields } : null) };
}
