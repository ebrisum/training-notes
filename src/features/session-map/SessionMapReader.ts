import type { JournalEntry, SourceAdapter } from "../../contracts";
import { utf8ByteLength } from "../../domain/data";
import { buildSessionMapRoute } from "../../domain/sessionMap";
import type { SessionMapRoute } from "../../domain/sessionMap";

/** Reads only the selected saved route through the existing bounded GPX parser port. */
export class SessionMapReader {
  constructor(private readonly source?: Pick<SourceAdapter, "parse">) {}
  read(entry: JournalEntry): SessionMapRoute {
    if (entry.kind !== "session" || entry.schemaVersion === 1) return buildSessionMapRoute([]);
    const content = entry.source.originalGpx;
    if (!content) return buildSessionMapRoute([]);
    if (!this.source) throw new Error("The local GPX reader is unavailable in this build.");
    const parsed = this.source.parse({ name: "saved-session.gpx", content, byteLength: utf8ByteLength(content) });
    return buildSessionMapRoute(parsed.observations);
  }
}
