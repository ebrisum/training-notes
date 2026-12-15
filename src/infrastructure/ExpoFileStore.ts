import * as FileSystem from "expo-file-system/legacy";
import type { FileStore } from "../contracts";
/** Restricts storage to one app-owned namespace, with same-directory staging. */
export class ExpoFileStore implements FileStore {
  constructor(private readonly directory: string) {}
  private path(name: string): string {
    if (!/^[A-Za-z0-9_-]+\.r[1-9][0-9]*\.(json|md|gpx|visibility)$/.test(name))
      throw new Error("Unsafe local filename");
    return `${this.directory}/${name}`;
  }
  private async ensure(): Promise<void> {
    await FileSystem.makeDirectoryAsync(this.directory, {
      intermediates: true,
    });
  }
  async list(): Promise<readonly string[]> {
    await this.ensure();
    return (await FileSystem.readDirectoryAsync(this.directory)).filter(
      (name) => !name.endsWith(".tmp"),
    );
  }
  read(name: string): Promise<string> {
    return FileSystem.readAsStringAsync(this.path(name));
  }
  async writeAtomic(name: string, content: string): Promise<void> {
    await this.ensure();
    const destination = this.path(name);
    const info = await FileSystem.getInfoAsync(destination);
    if (info.exists) {
      if ((await FileSystem.readAsStringAsync(destination)) === content) return;
      throw new Error("Immutable local revision already exists");
    }
    const temporary = `${destination}.tmp`;
    await FileSystem.writeAsStringAsync(temporary, content);
    await FileSystem.moveAsync({ from: temporary, to: destination });
  }
}
