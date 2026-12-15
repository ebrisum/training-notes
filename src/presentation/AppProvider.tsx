import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { AppState } from "react-native";
import type {
  ImportPort,
  JournalCommandPort,
  JournalEntry,
  JournalPort,
  SourcePicker,
  SourceAdapter,
} from "../contracts";
import type { MetricOutputPort, MetricPort } from "../contracts/metrics";
import type { PersonalDashboardPort } from "../contracts/personalDashboards";
import type { DesignerFilePort, DesignerPort } from "../contracts/designer";
import type { AutomationPort } from "../contracts/automation";
import type { RecipeFilePort, RecipePort } from "../contracts/recipeInstallation";
import type { IncludedRecipePort } from "../contracts/recipeCollection";
import type { RecordingPort } from "../contracts/recording";
import type { SessionFolderPort } from "../contracts/sessionFolder";
import type { SensorPort } from "../contracts/sensors";
import type { ThresholdRulePort } from "../contracts/thresholdRule";
import type { TrainingPort } from "../contracts/training";
import type { CalendarExchangePort } from "../contracts/calendarExchange";
import type { SessionStudioPort } from "../contracts/sessionStudio";
import type { ActivityProfilePort } from "../contracts/activityProfile";
import type { JournalFilesPort } from "../contracts/sessionData";
export interface AppRuntime {
  readonly recording?: RecordingPort | undefined;
  readonly sessionMapSource?: SourceAdapter;
  readonly calendarExchange?: CalendarExchangePort | undefined;
  readonly sessionStudio?: SessionStudioPort | undefined;
  readonly activityProfiles?: ActivityProfilePort | undefined;
  readonly journalFiles?: JournalFilesPort | undefined;
  readonly sessionFolders?: SessionFolderPort | undefined;
  readonly sensors?: SensorPort | undefined;
  readonly journal: JournalPort;
  readonly commands: JournalCommandPort;
  readonly importer: ImportPort;
  readonly sourcePicker: SourcePicker;
  readonly metrics: MetricPort;
  readonly outputs: MetricOutputPort;
  readonly personalDashboards: PersonalDashboardPort;
  readonly designer: DesignerPort;
  readonly designerFiles?: DesignerFilePort | undefined;
  readonly automation: AutomationPort;
  readonly recipes: RecipePort;
  readonly recipeCollection: IncludedRecipePort;
  readonly recipeFiles: RecipeFilePort;
  readonly thresholdRules: ThresholdRulePort;
  readonly training: TrainingPort;
  readonly timeZone: string;
  readonly synthetic: boolean;
  readonly storageLabel: string;
}
type State =
  | { status: "loading" }
  | { status: "error" }
  | {
      status: "ready";
      runtime: AppRuntime;
      entries: readonly JournalEntry[];
      refreshing: boolean;
      refreshError: string | null;
    };
const Context = createContext<{
  state: State;
  automationRefresh: number;
  reload: () => void;
  refresh: () => Promise<void>;
} | null>(null);
export function AppProvider({
  initialize,
  children,
}: {
  initialize: () => Promise<AppRuntime>;
  children: React.ReactNode;
}) {
  const [state, setState] = useState<State>({ status: "loading" });
  const [automationRefresh, setAutomationRefresh] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const runtimeRef = useRef<AppRuntime | null>(null);
  const mounted = useRef(false);
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    const runtime = runtimeRef.current;
    if (!runtime) throw new Error("The local journal is not open yet.");
    const request = ++generation.current;
    setState((current) =>
      current.status === "ready"
        ? { ...current, refreshing: true, refreshError: null }
        : current,
    );
    try {
      const entries = await runtime.journal.list();
      if (mounted.current && generation.current === request)
        setState({
          status: "ready",
          runtime,
          entries,
          refreshing: false,
          refreshError: null,
        });
    } catch (error) {
      if (mounted.current && generation.current === request)
        setState((current) =>
          current.status === "ready"
            ? {
                ...current,
                refreshing: false,
                refreshError:
                  "Couldn’t refresh your journal. Your local files are preserved.",
              }
            : { status: "error" },
        );
      throw error;
    }
  }, []);
  const reload = useCallback(() => {
    if (runtimeRef.current) {
      void refresh().catch(() => undefined);
      return;
    }
    setState({ status: "loading" });
    setAttempt((value) => value + 1);
  }, [refresh]);
  useEffect(() => {
    let active = true;
    mounted.current = true;
    const request = ++generation.current;
    void initialize()
      .then(async (runtime) => {
        if (!active) return;
        runtimeRef.current = runtime;
        const entries = await runtime.journal.list();
        if (active && generation.current === request)
          setState({
            status: "ready",
            runtime,
            entries,
            refreshing: false,
            refreshError: null,
          });
      })
      .catch(() => {
        if (active && generation.current === request)
          setState({ status: "error" });
      });
    return () => {
      active = false;
      mounted.current = false;
    };
  }, [initialize, attempt]);
  const runtime = state.status === "ready" ? state.runtime : null;
  useEffect(() => {
    if (!runtime || runtime.synthetic) return;
    let active = true;
    const resume = () => {
      void runtime.automation.evaluatePending()
        .catch(() => undefined)
        .finally(() => {
          if (active) setAutomationRefresh((value) => value + 1);
        });
    };
    if (AppState.currentState !== "background" && AppState.currentState !== "inactive") resume();
    const subscription = AppState.addEventListener("change", (status) => {
      if (status === "active") resume();
    });
    return () => {
      active = false;
      subscription.remove();
    };
  }, [runtime]);
  return (
    <Context.Provider value={{ state, automationRefresh, reload, refresh }}>
      {children}
    </Context.Provider>
  );
}
export function useApp() {
  const value = useContext(Context);
  if (!value) throw new Error("AppProvider is required");
  return value;
}
