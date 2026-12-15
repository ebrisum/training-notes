import { XMLParser, XMLValidator } from "fast-xml-parser";
import type {
  ImportFile,
  Observation,
  ParsedSource,
  SourceAdapter,
} from "../contracts";
import {
  GPX_MAX_BYTES,
  GPX_MAX_POINTS,
  normalizeObservation,
  utf8ByteLength,
} from "../domain";

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid GPX structure");
  return value as Record<string, unknown>;
}
function array(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : value === undefined ? [] : [value];
}
function gpxElement(value: unknown): Record<string, unknown> {
  const element = object(value);
  if (
    element["@_xmlns"] !== undefined &&
    element["@_xmlns"] !== "http://www.topografix.com/GPX/1/1"
  )
    throw new Error("Unsupported namespace on a GPX track element");
  return element;
}
/** A lexical resource guard only; XML grammar is validated by the trusted XML parser. */
function assertXmlBounds(content: string): void {
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(content))
    throw new Error("GPX DTD and entity declarations are not supported");
  let cursor = 0,
    depth = 0,
    nodes = 0,
    points = 0;
  while ((cursor = content.indexOf("<", cursor)) !== -1) {
    let terminator: string | undefined;
    if (content.startsWith("<!--", cursor)) terminator = "-->";
    else if (content.startsWith("<![CDATA[", cursor)) terminator = "]]>";
    else if (content.startsWith("<?", cursor)) terminator = "?>";
    if (terminator) {
      const end = content.indexOf(terminator, cursor + 2);
      if (end === -1) throw new Error("Malformed GPX XML");
      cursor = end + terminator.length;
      continue;
    }
    let quote = "",
      end = cursor + 1;
    for (; end < content.length; end++) {
      const character = content[end]!;
      if (quote) {
        if (character === quote) quote = "";
      } else if (character === '"' || character === "'") quote = character;
      else if (character === ">") break;
    }
    if (end === content.length) throw new Error("Malformed GPX XML");
    const tag = content.slice(cursor + 1, end).trim();
    if (tag.startsWith("!")) throw new Error("Unsupported GPX XML declaration");
    if (tag.startsWith("/")) depth--;
    else {
      nodes++;
      if (/^trkpt(?:\s|\/|$)/.test(tag)) points++;
      if (!tag.endsWith("/")) depth++;
    }
    if (depth < 0 || depth > 32 || nodes > 100_000 || points > GPX_MAX_POINTS)
      throw new Error("GPX exceeds supported XML depth, node or point limits");
    cursor = end + 1;
  }
  if (depth !== 0) throw new Error("Malformed GPX XML");
}
/** Supports bounded GPX 1.1 tracks with coordinates and qualified times, never remote resources. */
export class GpxSourceAdapter implements SourceAdapter {
  constructor(private readonly minimumPoints: 1 | 2 = 2) {}
  readonly capabilities = {
    id: "gpx-1",
    fields: ["position.latitude", "position.longitude", "observation.instant"],
    units: ["degree", "degree", "UTC ISO-8601"],
    permissions: ["user-selected-file"],
    availability: "local-file",
  } as const;
  parse(file: ImportFile): ParsedSource {
    if (
      typeof file.name !== "string" ||
      !file.name.trim() ||
      file.name.length > 255 ||
      /[\u0000-\u001f]/.test(file.name)
    )
      throw new Error("Invalid source filename");
    if (
      typeof file.content !== "string" ||
      !Number.isSafeInteger(file.byteLength) ||
      file.byteLength < 1 ||
      file.byteLength > GPX_MAX_BYTES ||
      utf8ByteLength(file.content) !== file.byteLength
    )
      throw new Error("GPX must be valid UTF-8 and no larger than 2 MiB");
    const encoding = file.content.match(
      /^\uFEFF?\s*<\?xml\b[^?]*\bencoding\s*=\s*["']([^"']+)["']/i,
    )?.[1];
    if (encoding && !/^utf-?8$/i.test(encoding))
      throw new Error("Only UTF-8 GPX files are supported");
    assertXmlBounds(file.content);
    const validation = XMLValidator.validate(file.content);
    if (validation !== true) throw new Error("Malformed GPX XML");
    const parsed: unknown = new XMLParser({
      ignoreAttributes: false,
      parseTagValue: false,
      parseAttributeValue: false,
      trimValues: true,
      processEntities: false,
      isArray: (name: string) => ["trk", "trkseg", "trkpt"].includes(name),
    }).parse(file.content);
    const root = object(object(parsed).gpx);
    if (
      root["@_version"] !== "1.1" ||
      root["@_xmlns"] !== "http://www.topografix.com/GPX/1/1"
    )
      throw new Error(
        "Only unprefixed GPX 1.1 tracks in the GPX namespace are supported",
      );
    const observations: Observation[] = [];
    let segment = 0;
    for (const trackValue of array(root.trk)) {
      const track = gpxElement(trackValue);
      for (const segmentValue of array(track.trkseg)) {
        const trackSegment = gpxElement(segmentValue);
        const segmentPoints = array(trackSegment.trkpt);
        if (!segmentPoints.length) continue;
        for (const pointValue of segmentPoints) {
          const point = gpxElement(pointValue);
          const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;
          if (
            typeof point["@_lat"] !== "string" ||
            !decimal.test(point["@_lat"]) ||
            typeof point["@_lon"] !== "string" ||
            !decimal.test(point["@_lon"]) ||
            typeof point.time !== "string"
          )
            throw new Error(
              "Every GPX trackpoint needs decimal coordinates and a timezone-qualified time",
            );
          const observation = normalizeObservation({
            latitudeDegrees: Number(point["@_lat"]),
            longitudeDegrees: Number(point["@_lon"]),
            instant: point.time,
            segment,
          });
          const previous = observations[observations.length - 1];
          if (previous && observation.instant <= previous.instant)
            throw new Error(
              "GPX timestamps must increase strictly across all track segments",
            );
          observations.push(observation);
          if (observations.length > GPX_MAX_POINTS)
            throw new Error("GPX exceeds the 20,000 trackpoint limit");
        }
        segment++;
      }
    }
    if (observations.length < this.minimumPoints)
      throw new Error(this.minimumPoints === 1 ? "GPX needs a timed trackpoint" : "GPX needs at least two timed trackpoints");
    const firstTrack = array(root.trk)[0];
    const metadataName = root.metadata && object(root.metadata).name;
    const trackName = firstTrack && object(firstTrack).name;
    const name =
      typeof trackName === "string"
        ? trackName
        : typeof metadataName === "string"
          ? metadataName
          : file.name.replace(/\.gpx$/i, "");
    return {
      name: name.slice(0, 500) || "Imported session",
      observations,
      segmentCount: segment,
    };
  }
}
