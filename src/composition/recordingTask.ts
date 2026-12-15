import * as Location from "expo-location";
import * as TaskManager from "expo-task-manager";
import { openDatabaseAsync } from "expo-sqlite";
import { Platform } from "react-native";
import type { Database } from "../contracts";
import type { RecordingLocationPort } from "../contracts/recording";
import {
  appendRecordingPoints,
  pauseInterruptedRecording,
  RECORDING_LIMITS,
} from "../domain/recording";
import { ExpoDatabase } from "../infrastructure/ExpoDatabase";
import { SQLiteRecordingStore } from "../infrastructure/SQLiteRecordingStore";
import { recordingSensorSchema } from "../infrastructure/SQLiteSensorTrace";

const taskName = "training-notes-recording-location-v1";
let connection: Promise<Database> | undefined;
async function openStore(): Promise<Database> {
  const native = await openDatabaseAsync(
    "training-notes-active-recording.sqlite",
  );
  try {
    await native.execAsync(
      `PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 3000; CREATE TABLE IF NOT EXISTS active_recording (slot INTEGER PRIMARY KEY CHECK(slot = 1), payload TEXT NOT NULL); ${recordingSensorSchema}`,
    );
    return new ExpoDatabase(native);
  } catch (failure) {
    await native.closeAsync().catch(() => undefined);
    throw failure;
  }
}

export function getRecordingDatabase() {
  connection ??= openStore().catch((failure) => {
    connection = undefined;
    throw failure;
  });
  return connection;
}

export const recordingStore = new SQLiteRecordingStore(getRecordingDatabase);

if (Platform.OS !== "web" && !TaskManager.isTaskDefined(taskName)) {
  TaskManager.defineTask<{ locations?: Location.LocationObject[] }>(
    taskName,
    async ({ data, error }) => {
      if (!error && !data?.locations?.length) return;
      const samples = (data?.locations ?? []).map(({ timestamp, coords }) => ({
        timestamp,
        latitude: coords.latitude,
        longitude: coords.longitude,
        accuracy: coords.accuracy,
      }));
      const state = await recordingStore.update((current) => {
        if (!current || current.mode !== "outdoor") return current;
        return error
          ? pauseInterruptedRecording(current)
          : appendRecordingPoints(current, samples, Date.now());
      });
      if (
        state?.status === "paused" &&
        (error || state.points.length >= RECORDING_LIMITS.points)
      ) {
        const latest = await recordingStore.read();
        if (
          latest?.id === state.id &&
          latest.segment === state.segment &&
          latest.status === "paused" &&
          (await Location.hasStartedLocationUpdatesAsync(taskName))
        )
          await Location.stopLocationUpdatesAsync(taskName).catch(
            () => undefined,
          );
      }
    },
  );
}

export class ExpoRecordingLocations implements RecordingLocationPort {
  isRunning() {
    return Location.hasStartedLocationUpdatesAsync(taskName);
  }

  async prepare() {
    if (!(await TaskManager.isAvailableAsync()))
      throw new Error(
        "Outdoor recording requires the installed Training Notes app.",
      );
    if (!(await Location.hasServicesEnabledAsync()))
      throw new Error(
        "Turn on location services before starting an outdoor recording.",
      );
    if (!(await Location.requestForegroundPermissionsAsync()).granted)
      throw new Error("Allow location access to record an outdoor route.");
    if (!(await Location.requestBackgroundPermissionsAsync()).granted)
      throw new Error(
        "Allow background location in system settings to record while your phone is locked.",
      );
  }
  async start() {
    await Location.startLocationUpdatesAsync(taskName, {
      accuracy: Location.Accuracy.High,
      timeInterval: 5_000,
      distanceInterval: 5,
      pausesUpdatesAutomatically: false,
      showsBackgroundLocationIndicator: true,
      activityType: Location.ActivityType.Fitness,
      foregroundService: {
        notificationTitle: "Training Notes is recording",
        notificationBody: "Your route is being saved on this device.",
        killServiceOnDestroy: true,
      },
    });
  }
  async stop() {
    if (await Location.hasStartedLocationUpdatesAsync(taskName))
      await Location.stopLocationUpdatesAsync(taskName);
  }
}
