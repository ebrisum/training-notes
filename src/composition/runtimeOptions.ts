/** Demo mode is an explicit development choice, never a production default. */
export function resolveStorageConfiguration(
  development: boolean,
  demoRequested: boolean,
) {
  const synthetic = development && demoRequested;
  return {
    synthetic,
    namespace: synthetic ? "TrainingNotes-development" : "TrainingNotes",
    databaseName: synthetic
      ? "training-notes-development.db"
      : "training-notes.db",
  } as const;
}
