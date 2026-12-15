/**
 * Plan titles from imported calendars often carry a time slot, an emoji, a zone and a duration in one string:
 * "PM · 🚴 Easy spin Z2 · 1:00". The UI shows each part in its own place (SPEC §8), so this splits them.
 * The raw title stays stored; this is only applied for display.
 */
export type CleanPlanTitle = {
  title: string;
  slot?: string;
  duration?: string;
  zone?: string;
};

const EMOJI = /[\p{Extended_Pictographic}\p{Regional_Indicator}\u{1F3FB}-\u{1F3FF}‍️⃣]/gu;
const SLOT = /^(AM|PM|morning|afternoon|evening|ochtend|middag|avond)$/i;
const DURATION = /^(\d{1,2}:\d{2}(:\d{2})?|\d+(\.\d+)?\s?(h|u|hr|hrs|uur|min|mins|m|minutes|minuten))$/i;
const ZONE = /\b(Z[1-7](?:[-–/]Z?[1-7])?)\b/i;

export function stripEmoji(text: string): string {
  return text.replace(EMOJI, "").replace(/\s{2,}/g, " ").trim();
}

export function cleanPlanTitle(raw: string): CleanPlanTitle {
  const parts = stripEmoji(raw).split(/\s*[·|•]\s*/).map((part) => part.trim()).filter(Boolean);
  const result: CleanPlanTitle = { title: "" };
  const rest: string[] = [];
  for (const part of parts) {
    if (!result.slot && SLOT.test(part)) result.slot = part.toUpperCase().length === 2 ? part.toUpperCase() : part;
    else if (!result.duration && DURATION.test(part)) result.duration = part;
    else rest.push(part);
  }
  let title = rest.join(" · ");
  const zone = ZONE.exec(title);
  if (zone && zone[1]) {
    result.zone = zone[1].toUpperCase();
    const without = title.replace(zone[0], "").replace(/\s{2,}/g, " ").replace(/\s+([,.])/g, "$1").trim();
    if (without) title = without;
  }
  result.title = title || "Workout";
  return result;
}
