import type { LookCheckResult, ValidationResult } from "../../contracts/designer";
import { DESIGNER_LIMITS } from "./registry";

/**
 * Sandbox tier (SPEC §11), behind a feature flag. Code runs only inside an isolated WebView whose
 * page is built by `sandboxDocument`: CSP default-src 'none', no network, no storage, and a single
 * bridge call `render(data, theme, box)` that must return an SVG string. These static checks run
 * before a draft is shown; the CSP is the enforcement boundary.
 */

const FORBIDDEN: readonly [RegExp, string][] = [
  [/\bfetch\s*\(/, "network access (fetch)"],
  [/XMLHttpRequest/, "network access (XMLHttpRequest)"],
  [/WebSocket|EventSource/, "network access (sockets)"],
  [/\bimport\s*\(|\bimportScripts\b|\brequire\s*\(/, "loading other code"],
  [/localStorage|sessionStorage|indexedDB|caches\b|document\.cookie/, "storage access"],
  [/\beval\s*\(|\bFunction\s*\(/, "generating code at runtime"],
  [/setInterval|requestAnimationFrame/, "animation loops"],
  [/window\.(parent|top|opener)|postMessage|ReactNativeWebView/, "talking to the app or other modules"],
  [/navigator\.|location\s*[.=]|<a\s|href\s*=/i, "links or navigation"],
  [/<input|<textarea|contenteditable/i, "text input"],
];

export function checkSandboxCode(code: string): ValidationResult | null {
  const bytes = new TextEncoder().encode(code).length;
  if (bytes > DESIGNER_LIMITS.sandboxCodeKb * 1024)
    return { ok: false, code: "SCHEMA_INVALID", path: "sandbox.code", message: `Sandbox code is ${Math.ceil(bytes / 1024)} KB; the limit is ${DESIGNER_LIMITS.sandboxCodeKb} KB.` };
  if (!/function\s+render\s*\(/.test(code))
    return { ok: false, code: "SCHEMA_INVALID", path: "sandbox.code", message: "Sandbox code must define function render(data, theme, box) returning SVG." };
  for (const [pattern, what] of FORBIDDEN)
    if (pattern.test(code)) return { ok: false, code: "SCHEMA_INVALID", path: "sandbox.code", message: `Sandbox code cannot use ${what}.` };
  return null;
}

export const SANDBOX_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; font-src 'none'; media-src 'none'; object-src 'none'; worker-src 'none'; manifest-src 'none'; form-action 'none'; frame-src 'none'; child-src 'none'; base-uri 'none'";

/** The sandbox page may load nothing but itself: every navigation is refused. */
export const allowSandboxNavigation = (url: string) => url === "about:blank";

/** Native side gives up on a drawing after this long (covers endless loops; the WebView is then unmounted). */
export const SANDBOX_TIMEOUT_MS = 1500;
export const SANDBOX_MAX_SVG_BYTES = 200 * 1024;
export const SANDBOX_MAX_ELEMENTS = 4000;

/**
 * Drawing elements and attributes that may leave the sandbox. Everything else is dropped before
 * the SVG reaches the native renderer: no <image>, <use>, <foreignObject>, <script>, <style>,
 * no event handlers, no external references (href or url() pointing anywhere but "#id").
 */
const SVG_ELEMENTS = new Set(["svg", "g", "path", "rect", "circle", "ellipse", "line", "polyline", "polygon", "text", "tspan", "title", "desc", "defs", "lineargradient", "radialgradient", "stop", "clippath", "mask", "pattern"]);
const SVG_ATTRIBUTES = new Set([
  "xmlns", "viewbox", "width", "height", "x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry", "d", "points", "transform", "id",
  "fill", "fill-opacity", "fill-rule", "stroke", "stroke-width", "stroke-opacity", "stroke-dasharray", "stroke-dashoffset", "stroke-linecap", "stroke-linejoin",
  "opacity", "font-size", "font-weight", "font-family", "text-anchor", "dominant-baseline", "dx", "dy", "offset", "stop-color", "stop-opacity",
  "clip-path", "mask", "gradientunits", "gradienttransform", "patternunits", "preserveaspectratio", "role", "aria-label", "letter-spacing",
]);
const DROP_WITH_CONTENT = new Set(["script", "style", "foreignobject", "image", "use", "iframe", "a", "animate", "set", "animatetransform", "animatemotion", "feimage", "filter", "metadata", "switch"]);

export interface SanitizedSvg { readonly svg: string; readonly removed: readonly string[] }

const escapeAttr = (value: string) => value.replace(/&(?!(amp|lt|gt|quot|#\d+);)/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/** Allowlist sanitizer for SVG returned by sandbox code. Throws on output that is not a single, bounded SVG. */
export function sanitizeSvg(svg: string): SanitizedSvg {
  if (new TextEncoder().encode(svg).length > SANDBOX_MAX_SVG_BYTES) throw new Error(`Drawing is larger than ${SANDBOX_MAX_SVG_BYTES / 1024} KB.`);
  const removed = new Set<string>();
  const out: string[] = [];
  const open: string[] = [];
  let dropDepth = 0;
  let elements = 0;
  const token = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<![^>]*>|<\?[\s\S]*?\?>|<\/\s*([A-Za-z][\w:.-]*)\s*>|<([A-Za-z][\w:.-]*)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>|([^<]+)|(<)/g;
  for (const match of svg.matchAll(token)) {
    const [whole, closeName, openName, attrs = "", selfClose, text, stray] = match;
    if (stray) throw new Error("Drawing is not well-formed SVG.");
    if (text !== undefined) { if (!dropDepth) out.push(text.replace(/>/g, "&gt;")); continue; }
    if (closeName) {
      const name = closeName.toLowerCase();
      if (open.at(-1) !== name) throw new Error("Drawing is not well-formed SVG.");
      open.pop();
      if (dropDepth) { dropDepth--; continue; }
      out.push(`</${name === "lineargradient" ? "linearGradient" : name === "radialgradient" ? "radialGradient" : name === "clippath" ? "clipPath" : name}>`);
      continue;
    }
    if (!openName) { removed.add(whole.startsWith("<!--") ? "comments" : "declarations"); continue; }
    const name = openName.toLowerCase();
    if (++elements > SANDBOX_MAX_ELEMENTS) throw new Error(`Drawing has more than ${SANDBOX_MAX_ELEMENTS} elements.`);
    if (!selfClose) open.push(name);
    if (dropDepth || DROP_WITH_CONTENT.has(name) || !SVG_ELEMENTS.has(name)) {
      removed.add(`<${name}>`);
      if (!selfClose) dropDepth++;
      continue;
    }
    if (out.length === 0 && name !== "svg") throw new Error("Drawing must start with <svg>.");
    const kept: string[] = [];
    for (const attr of attrs.matchAll(/([^\s=>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
      const key = attr[1]!.toLowerCase();
      const value = attr[2] ?? attr[3] ?? attr[4] ?? "";
      const external = /url\s*\(\s*['"]?\s*(?!#)/i.test(value) || /javascript:|data:|https?:|\/\//i.test(value) || /&#|\\/.test(value);
      if (!SVG_ATTRIBUTES.has(key) || key.startsWith("on") || external) { removed.add(key.startsWith("on") ? "event handlers" : external ? "external references" : `@${key}`); continue; }
      kept.push(`${attr[1]}="${escapeAttr(value)}"`);
    }
    const tag = name === "lineargradient" ? "linearGradient" : name === "radialgradient" ? "radialGradient" : name === "clippath" ? "clipPath" : name;
    out.push(`<${tag}${kept.length ? ` ${kept.join(" ")}` : ""}${selfClose ? "/" : ""}>`);
  }
  if (open.length) throw new Error("Drawing is not well-formed SVG.");
  const result = out.join("").trim();
  if (!result.startsWith("<svg")) throw new Error("Drawing must be an <svg> element.");
  return { svg: result, removed: [...removed] };
}

const escapeScript = (text: string) => text.replace(/<\/script/gi, "<\\/script").replace(/<!--/g, "<\\!--");

/** The only page a sandbox module ever runs in. The bridge reports the SVG (or an error) back once. */
export function sandboxDocument(code: string, data: unknown, theme: unknown, box: { width: number; height: number }): string {
  const payload = JSON.stringify({ data, theme, box }).replace(/</g, "\\u003c");
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${SANDBOX_CSP}"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;overflow:hidden;background:transparent}</style></head><body><div id="out"></div><script>
"use strict";
(function(){
var input=${payload};var send=window.ReactNativeWebView?window.ReactNativeWebView.postMessage.bind(window.ReactNativeWebView):function(){};
try{delete window.fetch;delete window.XMLHttpRequest;delete window.WebSocket;delete window.localStorage;delete window.sessionStorage;delete window.indexedDB;}catch(e){}
var t0=Date.now();var svg;
try{svg=(function(){${escapeScript(code)}
return render(input.data,input.theme,input.box);})();}catch(e){send(JSON.stringify({error:String(e&&e.message||e)}));return;}
var ms=Date.now()-t0;
if(typeof svg!=="string"){send(JSON.stringify({error:"render must return an SVG string"}));return;}
send(JSON.stringify({svg:svg,ms:ms}));
})();
</script></body></html>`;
}

const HEX = /#([0-9a-f]{6}|[0-9a-f]{3})\b/gi;
function rgb(hex: string): [number, number, number] {
  const h = hex.length === 4 ? hex.slice(1).split("").map((c) => c + c).join("") : hex.slice(1);
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
}
function luminance(hex: string) {
  const [r, g, b] = rgb(hex).map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x! + 0.05) / (y! + 0.05);
}
function nearest(hex: string, palette: readonly string[]): string {
  const [r, g, b] = rgb(hex);
  let best = palette[0]!, distance = Infinity;
  for (const candidate of palette) {
    const [cr, cg, cb] = rgb(candidate);
    const d = (cr - r) ** 2 + (cg - g) ** 2 + (cb - b) ** 2;
    if (d < distance) { best = candidate; distance = d; }
  }
  return best;
}

export interface LookTheme { readonly palette: readonly string[]; readonly surface: string; readonly ink: string; readonly fontFamily: string }

/** Look check before approval: contrast, palette, type, bounds, readable. Returns the cleaned SVG. */
export function lookCheck(svg: string, box: { width: number; height: number }, theme: LookTheme, renderMs: number): { svg: string; result: LookCheckResult } {
  const palette = theme.palette.map((c) => c.toUpperCase());
  let replaced = 0;
  let cleaned = svg.replace(HEX, (match) => {
    const upper = match.toUpperCase();
    if (palette.includes(upper)) return upper;
    replaced++;
    return nearest(upper, palette);
  }).replace(/\b(rgb|rgba|hsl|hsla)\([^)]*\)/gi, () => { replaced++; return theme.ink; });
  const fontsForced = /font-family\s*[:=]/i.test(cleaned);
  cleaned = cleaned.replace(/font-family\s*=\s*"[^"]*"/gi, `font-family="${theme.fontFamily}"`).replace(/font-family\s*:\s*[^;"]+/gi, `font-family:${theme.fontFamily}`);
  const textFills = [...cleaned.matchAll(/<text[^>]*fill="(#[0-9A-F]{6})"/gi)].map((m) => m[1]!);
  const lowContrast = textFills.filter((fill) => contrast(fill, theme.surface) < 4.5);
  cleaned = cleaned.replace(/(<text[^>]*fill=")(#[0-9A-F]{6})(")/gi, (all, a: string, fill: string, b: string) => contrast(fill, theme.surface) < 4.5 ? `${a}${theme.ink}${b}` : all);
  const viewBox = /viewBox="\s*(-?[\d.]+)\s+(-?[\d.]+)\s+([\d.]+)\s+([\d.]+)\s*"/.exec(cleaned);
  const widthAttr = /<svg[^>]*\swidth="([\d.]+)"/.exec(cleaned);
  const heightAttr = /<svg[^>]*\sheight="([\d.]+)"/.exec(cleaned);
  const inBounds = !!viewBox && Number(viewBox[1]) >= 0 && Number(viewBox[2]) >= 0 && (!widthAttr || Number(widthAttr[1]) <= box.width) && (!heightAttr || Number(heightAttr[1]) <= box.height);
  const sizes = [...cleaned.matchAll(/font-size="([\d.]+)"/g)].map((m) => Number(m[1]));
  const scale = viewBox ? box.width / Number(viewBox[3]) : 1;
  const readable = sizes.every((size) => size * scale >= 8) && renderMs <= DESIGNER_LIMITS.sandboxRenderMs;
  const items: LookCheckResult["items"] = [
    { id: "contrast", ok: lowContrast.length === 0, note: lowContrast.length ? `${lowContrast.length} text colours raised to ink` : "Text passes 4.5:1" },
    { id: "palette", ok: replaced === 0, note: replaced ? `${replaced} colours replaced with palette colours` : "Only palette colours" },
    { id: "type", ok: true, note: fontsForced ? "App fonts forced" : "Uses app fonts" },
    { id: "bounds", ok: inBounds, note: inBounds ? "Stays inside its box" : "Draws outside its box" },
    { id: "readable", ok: readable, note: readable ? "Readable at size" : renderMs > DESIGNER_LIMITS.sandboxRenderMs ? `Took ${Math.round(renderMs)} ms (limit ${DESIGNER_LIMITS.sandboxRenderMs})` : "Text too small at this size" },
  ];
  return { svg: cleaned, result: { passed: items.filter((item) => item.ok).length, total: 5, items } };
}
