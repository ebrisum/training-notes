import * as DocumentPicker from "expo-document-picker";
import { File, FileMode } from "expo-file-system";
import type { SourcePicker } from "../contracts";
import { decodeUtf8, GPX_MAX_BYTES } from "../domain";
/** Reads one selected file with a hard byte limit, without an Expo cache copy. */
export class ExpoSourcePicker implements SourcePicker {
  async pickGpx(): ReturnType<SourcePicker["pickGpx"]> {
    const result = await DocumentPicker.getDocumentAsync({
      type: "*/*",
      copyToCacheDirectory: false,
      multiple: false,
    });
    if (result.canceled) return { status: "cancelled" };
    const asset = result.assets[0];
    if (!asset || !/\.gpx$/i.test(asset.name))
      throw new Error("Choose a GPX (.gpx) file");
    if (
      asset.size !== undefined &&
      (asset.size < 1 || asset.size > GPX_MAX_BYTES)
    )
      throw new Error("GPX must be no larger than 2 MiB");
    const handle = new File(asset.uri).open(FileMode.ReadOnly);
    try {
      // A provider may omit size. Read at most one byte beyond the cap.
      const buffer = new Uint8Array(GPX_MAX_BYTES + 1);
      let length = 0;
      while (length < buffer.length) {
        const bytes = await handle.readBytes(
          Math.min(64 * 1024, buffer.length - length),
        );
        if (!bytes.length) break;
        buffer.set(bytes, length);
        length += bytes.length;
      }
      const decoded = decodeUtf8(buffer.subarray(0, length));
      if (asset.size !== undefined && decoded.byteLength !== asset.size)
        throw new Error("Source file changed while reading; choose it again");
      return { status: "picked", file: { name: asset.name, ...decoded } };
    } finally {
      handle.close();
    }
  }
}
