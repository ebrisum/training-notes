import { getDocumentAsync } from "expo-document-picker";
import { File, FileMode, Paths } from "expo-file-system";
import { isAvailableAsync, shareAsync } from "expo-sharing";
import type { CalendarFilePort } from "../contracts/calendarExchange";
import { calendarExportFilename } from "../domain/calendarExchange";

const maxFileSize = 1024 * 1024;

export class ExpoCalendarFiles implements CalendarFilePort {
  async pick(): ReturnType<CalendarFilePort["pick"]> {
    const result = await getDocumentAsync({ type: "*/*", copyToCacheDirectory: true, multiple: false });
    if (result.canceled) return null;
    const asset = result.assets[0];
    const extension = asset?.name.split(".").at(-1)?.toLowerCase();
    if (!asset || (extension !== "csv" && extension !== "ics")) throw new Error("Choose an ICS or CSV schedule file.");
    if (asset.size !== undefined && asset.size > maxFileSize) throw new Error("Calendar files are limited to 1 MiB.");
    const handle = new File(asset.uri).open(FileMode.ReadOnly);
    try {
      const bytes = new Uint8Array(maxFileSize + 1);
      let count = 0;
      while (count < bytes.length) {
        const chunk = await handle.readBytes(Math.min(8192, bytes.length - count));
        if (!chunk.length) break;
        bytes.set(chunk, count);
        count += chunk.length;
      }
      if (count > maxFileSize || (asset.size !== undefined && asset.size !== count)) throw new Error("Schedule file size changed or exceeds 1 MiB.");
      return { name: asset.name, text: new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, count)), format: extension };
    } finally {
      handle.close();
    }
  }

  async shareIcs(text: string, filename?: string): Promise<void> {
    if (!(await isAvailableAsync())) throw new Error("File sharing is unavailable on this device.");
    const file = new File(Paths.cache, calendarExportFilename(filename));
    file.create({ overwrite: true });
    await file.write(text);
    await shareAsync(file.uri, { mimeType: "text/calendar", UTI: "com.apple.ical.ics", dialogTitle: "Share training calendar" });
  }
}
