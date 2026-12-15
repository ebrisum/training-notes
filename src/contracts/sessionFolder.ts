export const SESSION_FILE_NAMES = ["original.fit", "original.gpx", "streams.csv", "route.gpx", "notes.md", "session.json", "saved-moments.json"] as const;
export type SessionFileName = typeof SESSION_FILE_NAMES[number];
export type ExportFormat = "fit" | "csv" | "gpx" | "json";
export interface SavedMoment { readonly id: string; readonly start: number; readonly end: number; readonly label: string; readonly savedAt: string }

/** Raw storage for session folders; `null` folder = the sessions root (index.json). */
export interface SessionFolderStorage {
  read(folder: string | null, name: string): Promise<string | null>;
  write(folder: string | null, name: string, content: string | Uint8Array): Promise<void>;
  list(folder: string): Promise<readonly { readonly name: string; readonly bytes: number | null }[]>;
  listFolders(): Promise<readonly string[]>;
  removeFolder(folder: string): Promise<void>;
  share(folder: string, name: string, mime: string): Promise<void>;
  shareGenerated(name: string, content: string | Uint8Array, mime: string): Promise<void>;
  /** Copies the folder to a place the person picks in the system file browser. */
  saveToFiles?(folder: string): Promise<"saved" | "cancelled">;
}

export interface SessionFolderView {
  readonly folder: string;
  readonly files: readonly { readonly name: SessionFileName; readonly bytes: number | null; readonly role: string }[];
}

export interface SessionFolderPort {
  prepare(entryId: string): Promise<SessionFolderView>;
  savedMoments(entryId: string): Promise<readonly SavedMoment[]>;
  saveMoment(entryId: string, start: number, end: number, label: string): Promise<SavedMoment>;
  exportFile(entryId: string, format: ExportFormat): Promise<void>;
  saveToFiles?(entryId: string): Promise<"saved" | "cancelled">;
  forget(entryId: string): Promise<void>;
}
