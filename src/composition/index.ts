import { documentDirectory } from "expo-file-system/legacy";
import { openDatabaseAsync } from "expo-sqlite";
import {
  GpxImportService,
  JournalCommandService,
  JournalService,
  LocalDataReader,
} from "../application";
import { MetricService } from "../application/MetricService";
import { TrainingService } from "../application/TrainingService";
import { PersonalDashboardService } from "../application/PersonalDashboardService";
import { RecipeService } from "../application/RecipeService";
import { RecipeCollectionService } from "../application/RecipeCollectionService";
import { RecordingService } from "../application/RecordingService";
import { RecordingJournalSink } from "../application/RecordingJournalSink";
import { ExpoSportsSensors } from "../infrastructure/ExpoSportsSensors";
import { FileSensorRegistry } from "../infrastructure/FileSensorRegistry";
import { ExpoRecordingLocations, getRecordingDatabase, recordingStore } from "./recordingTask";
import { SQLiteSensorTrace } from "../infrastructure/SQLiteSensorTrace";
import { ExpoJournalFiles } from "../infrastructure/ExpoJournalFiles";
import { ExpoSessionFolders } from "../infrastructure/ExpoSessionFolders";
import { SessionFolderService } from "../application/SessionFolderService";
import {
  AutomationService,
  emptyAutomationSnapshot,
} from "../application/AutomationService";
import { emptyActivityProfiles, parseActivityProfiles } from "../domain/activityProfile";
import { ActivityProfileService } from "../application/ActivityProfileService";
import { parseAutomationSnapshot } from "../domain/automationSnapshot";
import { ThresholdRuleService } from "../application/ThresholdRuleService";
import {
  emptyDashboardSnapshot,
  parseDashboardSnapshot,
} from "../domain/dashboard";
import {
  builtInMetricDefinitions,
  parseMetricCatalogSnapshot,
} from "../domain/metrics";
import { emptyPlanSnapshot, parsePlanSnapshot } from "../domain/training";
import {
  emptyRecipeCollection,
  parseRecipeCollection,
} from "../domain/recipeInstallation";
import {
  migratePersonalDashboards,
  parsePersonalDashboards,
} from "../domain/personalDashboards";
import { FileRevisionStore } from "../infrastructure/FileRevisionStore";
import { ExpoRecipeFiles } from "../infrastructure/ExpoRecipeFiles";
import { ExpoDesignerFiles } from "../infrastructure/ExpoDesignerFiles";
import { IncludedRecipeSource } from "../infrastructure/IncludedRecipeSource";
import { developmentEntries } from "./developmentData";
import { resolveStorageConfiguration } from "./runtimeOptions";
import { selectJournalPort, selectWritePorts } from "./writeGuards";
import { CalendarExchangeService, emptyCalendarExchange, parseCalendarExchange } from "../application/CalendarExchangeService";
import { ExpoCalendarFiles } from "../infrastructure/ExpoCalendarFiles";
import { GoogleCalendarAdapter } from "../infrastructure/GoogleCalendarAdapter";
import { emptySessionStudio, parseSessionStudio, SessionStudioService } from "../application/SessionStudioService";
import { ExpoLoopRouter } from "../infrastructure/ExpoLoopRouter";
import { DesignerService } from "../application/DesignerService";
import { emptyDesignerDevice, migrateToDesigner, parseDesignerDevice, parseDesignerSnapshot, sampleSnapshot } from "../domain/designer";
import Constants from "expo-constants";
import { getRandomBytes } from "expo-crypto";

/** Sole native composition root; native adapter loading is captured by startup/retry UI. */
async function createRuntime() {
  if (!documentDirectory)
    throw new Error("Local document storage is unavailable on this platform.");
  const storage = resolveStorageConfiguration(
    __DEV__,
    process.env.EXPO_PUBLIC_TRAINING_NOTES_DEMO === "1",
  );
  const {
    ExpoDatabase,
    ExpoFileStore,
    FileSessionRepository,
    SQLiteSessionIndex,
    GpxSourceAdapter,
    ExpoSourcePicker,
    ExpoCryptoHasher,
    SystemClock,
    RandomIdGenerator,
  } = await import("../infrastructure");
  const database = await openDatabaseAsync(storage.databaseName);
  try {
    const repository = new FileSessionRepository(
      new ExpoFileStore(`${documentDirectory}${storage.namespace}/entries`),
      new SQLiteSessionIndex(new ExpoDatabase(database)),
    );
    await repository.initialize();
    if (storage.synthetic) {
      for (const entry of developmentEntries) {
        if (!(await repository.getById(entry.id))) await repository.save(entry);
      }
    }
    const clock = new SystemClock();
    const ids = new RandomIdGenerator();
    const hasher = new ExpoCryptoHasher();
    const reader = new LocalDataReader(repository);
    const path = `${documentDirectory}${storage.namespace}`;
    const metricFiles = new FileRevisionStore(
      new ExpoFileStore(`${path}/metrics`),
      () => ({ revision: 0, definitions: builtInMetricDefinitions() }),
      parseMetricCatalogSnapshot,
    );
    const trainingFiles = new FileRevisionStore(
      new ExpoFileStore(`${path}/training`),
      emptyPlanSnapshot,
      parsePlanSnapshot,
    );
    function requirePersonalMode() {
      if (storage.synthetic) throw new Error("Demo mode is read-only.");
    }
    const dashboardFiles = new FileRevisionStore(
      new ExpoFileStore(`${path}/dashboard`),
      emptyDashboardSnapshot,
      parseDashboardSnapshot,
    );
    const metrics = new MetricService(
      reader,
      {
        load: () => metricFiles.load(),
        save: async (snapshot, revision) => {
          requirePersonalMode();
          await metricFiles.save(snapshot, revision);
        },
      },
      clock,
      builtInMetricDefinitions(),
    );
    const thresholdRules: ThresholdRuleService = new ThresholdRuleService({
      evaluate: (ref, context, revision) =>
        recipes.evaluate(ref, context, revision),
    });
    const automationFiles = new FileRevisionStore(
      new ExpoFileStore(`${path}/adjustments`),
      async () => emptyAutomationSnapshot(await trainingFiles.load()),
      parseAutomationSnapshot,
    );
    const automation = new AutomationService(
      {
        load: () => automationFiles.load(),
        save: async (snapshot, revision) => {
          requirePersonalMode();
          await automationFiles.save(snapshot, revision);
        },
      },
      thresholdRules,
      clock,
      ids,
      repository,
    );
    const personalDashboardFiles = new FileRevisionStore(
      new ExpoFileStore(`${path}/personal-dashboards`),
      async () => migratePersonalDashboards(await dashboardFiles.load()),
      parsePersonalDashboards,
    );
    const personalDashboards = new PersonalDashboardService(
      {
        load: () => personalDashboardFiles.load(),
        save: async (snapshot, revision) => {
          requirePersonalMode();
          await personalDashboardFiles.save(snapshot, revision);
        },
      },
      ids,
      () => recipes.list(),
    );
    const designerFiles = new FileRevisionStore(
      new ExpoFileStore(`${path}/dashboard-designer`),
      async () => migrateToDesigner(await personalDashboardFiles.load().catch(() => null), clock.now()),
      parseDesignerSnapshot,
    );
    // Sample mode: a generated, labelled journal with its own designer file (never the athlete's files).
    const sampleDesignerFiles = new FileRevisionStore(
      new ExpoFileStore(`${path}/dashboard-designer-sample`),
      () => sampleSnapshot(clock.now()),
      parseDesignerSnapshot,
    );
    // Device settings (mode, pairing with the desktop companion). The file name predates pairing.
    const designerDeviceFiles = new FileRevisionStore(new ExpoFileStore(`${path}/dashboard-designer-mode`), emptyDesignerDevice, parseDesignerDevice);
    const designer = new DesignerService(
      {
        load: () => designerFiles.load(),
        save: async (snapshot, revision) => {
          requirePersonalMode();
          await designerFiles.save(snapshot, revision);
        },
        revisions: () => designerFiles.revisions(),
        loadRevision: (revision) => designerFiles.loadRevision(revision),
      },
      {
        load: () => sampleDesignerFiles.load(),
        save: (snapshot, revision) => sampleDesignerFiles.save(snapshot, revision),
        revisions: () => sampleDesignerFiles.revisions(),
        loadRevision: (revision) => sampleDesignerFiles.loadRevision(revision),
      },
      { load: () => designerDeviceFiles.load(), save: (device, revision) => designerDeviceFiles.save(device, revision) },
      repository,
      clock,
      () => {
        try { return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()); }
        catch { return new Date().toISOString().slice(0, 10); }
      },
      (count) => getRandomBytes(count),
      Constants.expoConfig?.version ?? "0.0.0",
    );
    const training = new TrainingService(automation.getPlanStore(), clock, ids);
    const recipeFiles = new FileRevisionStore(
      new ExpoFileStore(`${path}/recipes`),
      emptyRecipeCollection,
      parseRecipeCollection,
    );
    const recipes: RecipeService = new RecipeService(
      {
        load: () => recipeFiles.load(),
        save: async (snapshot, revision) => {
          requirePersonalMode();
          await recipeFiles.save(snapshot, revision);
        },
      },
      hasher,
      ids,
      { load: () => personalDashboards.selectedLayout() },
      metrics,
      (snapshot) =>
        new MetricService(
          reader,
          {
            load: async () => snapshot,
            save: async () => {
              throw new Error("Installed metric definitions are immutable");
            },
          },
          clock,
        ),
      training,
      automation,
    );
    const writes = selectWritePorts(
      new JournalCommandService(repository, clock, ids, (id, revision) =>
        automation.queueSessionCompleted(id, revision),
      ),
      new GpxImportService(
        repository,
        new GpxSourceAdapter(),
        hasher,
        clock,
        ids,
      ),
      new ExpoSourcePicker(),
      storage.synthetic,
    );
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const calendarExchange = new CalendarExchangeService(
      new FileRevisionStore(new ExpoFileStore(`${path}/calendar-exchange`), emptyCalendarExchange, parseCalendarExchange),
      training, new GoogleCalendarAdapter(timeZone), new ExpoCalendarFiles(), clock, ids, hasher, timeZone, storage.synthetic,
    );
    const sensorFiles = new ExpoFileStore(`${path}/sensor-recordings`);
    const sensorTrace = storage.synthetic ? undefined : new SQLiteSensorTrace(getRecordingDatabase, sensorFiles, (write) => recordingStore.schedule(write));
    const sessionMapSource = new GpxSourceAdapter(1);
    const journalFiles = storage.synthetic ? undefined : new ExpoJournalFiles(repository, sensorFiles);
    const sessionFolders = journalFiles
      ? new SessionFolderService(repository, (id) => journalFiles.sensorPackets(id), sessionMapSource, new ExpoSessionFolders(), clock)
      : undefined;
    const recordingSink = new RecordingJournalSink(repository, timeZone, async (id, revision) => {
      // The original file is written at Finish; a failure here is retried when the folder is next opened.
      await sessionFolders?.prepare(id).catch(() => undefined);
      await automation.queueSessionCompleted(id, revision);
    }, sensorTrace);
    const sessionStudio = storage.synthetic ? undefined : new SessionStudioService(
      new FileRevisionStore(new ExpoFileStore(`${path}/session-studio`), emptySessionStudio, parseSessionStudio),
      repository, training, calendarExchange, sessionMapSource, new ExpoLoopRouter(), ids, clock, timeZone,
    );
    const recording = storage.synthetic
      ? undefined
      : new RecordingService(
          recordingStore,
          {
            now: () => Date.now(),
            timeZone: () =>
              Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
          },
          ids,
          new ExpoRecordingLocations(),
          (snapshot) => recordingSink.save(snapshot),
          async (entryId, reopenedId) => {
            await recordingSink.discard(entryId, reopenedId);
            await sessionFolders?.forget(entryId).catch(() => undefined);
          },
        );
    return {
      journal: selectJournalPort(
        new JournalService(repository),
        storage.synthetic,
      ),
      ...writes,
      dataReader: reader,
      metrics,
      outputs: metrics,
      thresholdRules,
      automation,
      personalDashboards,
      designer,
      designerFiles: new ExpoDesignerFiles(),
      recipes,
      recipeCollection: new RecipeCollectionService(
        new IncludedRecipeSource(),
        hasher,
        recipes,
      ),
      recipeFiles: new ExpoRecipeFiles(),
      training,
      timeZone,
      recording,
      calendarExchange,
      sessionMapSource,
      sessionStudio,
      activityProfiles: new ActivityProfileService(storage.synthetic ? memoryProfiles() : new FileRevisionStore(new ExpoFileStore(`${path}/activity-profiles`), emptyActivityProfiles, parseActivityProfiles)),
      sensors: storage.synthetic ? undefined : new ExpoSportsSensors((packet) => sensorTrace?.capture(packet), new FileSensorRegistry(new ExpoFileStore(`${path}/sensors`))),
      journalFiles,
      sessionFolders,
      synthetic: storage.synthetic,
      storageLabel: storage.synthetic
        ? "Read-only development examples"
        : "Readable local records",
    };
  } catch (error) {
    try {
      await database.closeAsync();
    } catch {
      /* Preserve the original initialization failure. */
    }
    throw error;
  }
}

/** Sample-data mode keeps profile edits for the session only. */
function memoryProfiles() {
  let current = emptyActivityProfiles();
  return {
    load: async () => current,
    save: async (snapshot: typeof current, expected: number) => {
      if (current.revision !== expected) throw new Error("Configuration changed. Reload the latest version before saving.");
      current = snapshot;
    },
  };
}

let initialization: ReturnType<typeof createRuntime> | undefined;
export function initializeRuntime(): ReturnType<typeof createRuntime> {
  initialization ??= createRuntime().catch((error) => {
    initialization = undefined;
    throw error;
  });
  return initialization;
}
