import { Directory, File, Paths } from "expo-file-system";
import { isAvailableAsync, shareAsync } from "expo-sharing";
import type { SessionFolderStorage } from "../contracts/sessionFolder";

const SAFE_FOLDER = /^[a-z0-9_-]{1,80}$/;
const SAFE_FILE = /^[a-z0-9_.-]{1,80}\.(fit|gpx|csv|md|json)$/;
const MIME: Record<string, string> = { fit: "application/vnd.ant.fit", gpx: "application/gpx+xml", csv: "text/csv", md: "text/markdown", json: "application/json" };

/** TrainingNotes/sessions/<folder>/<file> inside the app's documents; names are checked before any path is built. */
export class ExpoSessionFolders implements SessionFolderStorage {
  private readonly root = new Directory(Paths.document, "TrainingNotes", "sessions");

  private dir(folder: string | null): Directory {
    if (folder !== null && !SAFE_FOLDER.test(folder)) throw new Error("Unsafe session folder name");
    const dir = folder === null ? this.root : new Directory(this.root, folder);
    if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
    return dir;
  }
  private file(folder: string | null, name: string): File {
    if (!SAFE_FILE.test(name)) throw new Error("Unsafe session file name");
    return new File(this.dir(folder), name);
  }

  async read(folder: string | null, name: string): Promise<string | null> {
    const file = this.file(folder, name);
    return file.exists ? file.text() : null;
  }
  async write(folder: string | null, name: string, content: string | Uint8Array): Promise<void> {
    const target = this.file(folder, name);
    const staging = new File(this.dir(folder), `${name}.tmp`);
    if (staging.exists) staging.delete();
    staging.create();
    await staging.write(content);
    if (target.exists) target.delete();
    staging.moveSync(target);
  }
  async list(folder: string) {
    return this.dir(folder).list().filter((item): item is File => item instanceof File && !item.name.endsWith(".tmp"))
      .map((file) => ({ name: file.name, bytes: file.size ?? null }));
  }
  async listFolders() {
    return this.dir(null).list().filter((item) => item instanceof Directory).map((item) => item.name);
  }
  async removeFolder(folder: string) {
    const dir = this.dir(folder);
    if (dir.exists) dir.delete();
  }
  async share(folder: string, name: string, mime: string) {
    if (!(await isAvailableAsync())) throw new Error("File sharing is unavailable on this device.");
    const file = this.file(folder, name);
    if (!file.exists) throw new Error("That file isn’t in the session folder.");
    // Share a copy named after the session so the receiving app shows something meaningful.
    const copy = new File(Paths.cache, `${folder}_${name}`);
    if (copy.exists) copy.delete();
    file.copySync(copy);
    await shareAsync(copy.uri, { dialogTitle: `${folder}_${name}`, mimeType: mime });
  }
  async shareGenerated(name: string, content: string | Uint8Array, mime: string) {
    if (!(await isAvailableAsync())) throw new Error("File sharing is unavailable on this device.");
    if (!SAFE_FILE.test(name)) throw new Error("Unsafe file name");
    const file = new File(Paths.cache, name);
    file.create({ overwrite: true });
    await file.write(content);
    await shareAsync(file.uri, { dialogTitle: name, mimeType: mime });
  }
  async saveToFiles(folder: string): Promise<"saved" | "cancelled"> {
    let picked: Directory;
    try { picked = await Directory.pickDirectoryAsync(); } catch { return "cancelled"; }
    if (!picked) return "cancelled";
    const target = picked.createDirectory(folder);
    for (const item of this.dir(folder).list()) {
      if (!(item instanceof File) || item.name.endsWith(".tmp")) continue;
      const extension = item.name.split(".").pop() ?? "";
      const out = target.createFile(item.name, MIME[extension] ?? "application/octet-stream");
      await out.write(await item.bytes());
    }
    return "saved";
  }
}
