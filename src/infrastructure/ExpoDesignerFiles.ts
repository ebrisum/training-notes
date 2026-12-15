import { getDocumentAsync } from "expo-document-picker";
import { File, Paths } from "expo-file-system";
import { isAvailableAsync, shareAsync } from "expo-sharing";
import type { DesignerFilePort } from "../contracts/designer";

/** Share/import JSON files for dashboard layouts and the desktop MCP companion. */
export class ExpoDesignerFiles implements DesignerFilePort {
  async shareJson(fileName: string, content: string, title: string): Promise<void> {
    if (!/^[a-z0-9._-]+\.json$/i.test(fileName)) throw new Error("Invalid file name.");
    if (!(await isAvailableAsync())) throw new Error("File sharing is unavailable on this device.");
    const file = new File(Paths.cache, fileName);
    file.create({ overwrite: true });
    await file.write(content);
    await shareAsync(file.uri, { mimeType: "application/json", UTI: "public.json", dialogTitle: title });
  }

  async pickJson(maxBytes: number): Promise<string | null> {
    const result = await getDocumentAsync({ copyToCacheDirectory: true, multiple: false, type: "*/*" });
    if (result.canceled) return null;
    const asset = result.assets[0];
    if (!asset || !/\.json$/i.test(asset.name)) throw new Error("Choose a .json file.");
    if (asset.size !== undefined && asset.size > maxBytes) throw new Error("This file is too large.");
    const text = await new File(asset.uri).text();
    if (text.length > maxBytes) throw new Error("This file is too large.");
    return text;
  }
}
