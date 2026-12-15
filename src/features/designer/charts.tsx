import React, { useState } from "react";
import { View } from "react-native";
import type { LayoutChangeEvent } from "react-native";
import Svg, { Circle, G, Line, Path, Polyline, Rect, Text as SvgText } from "react-native-svg";
import type { ModuleData, SeriesPoint, SizeKey, VisualId } from "../../contracts/designer";
import { designerFonts, useDesignerTheme, type DesignerPalette } from "../../design-system";
import { T } from "./ui";

/**
 * Chart parts. Each part receives data + size + theme only: no colours from the recipe.
 * Series colours come from tokens in fixed order (series1, series2, reference).
 */

export function fmt(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "–";
  const abs = Math.abs(value);
  const text = abs >= 100 ? value.toFixed(0) : abs >= 10 ? value.toFixed(1) : value.toFixed(2);
  return text.replace(/\.0+$/, "").replace(/(\.\d*[1-9])0+$/, "$1");
}

function useBox(): [{ width: number; height: number }, (event: LayoutChangeEvent) => void] {
  const [box, setBox] = useState({ width: 0, height: 0 });
  return [box, (event) => {
    const { width, height } = event.nativeEvent.layout;
    if (Math.abs(width - box.width) > 0.5 || Math.abs(height - box.height) > 0.5) setBox({ width, height });
  }];
}

function extent(values: readonly (number | null)[], fromZero = false, extra: readonly number[] = []): [number, number] {
  const xs = [...values.filter((v): v is number => v !== null), ...extra];
  if (!xs.length) return [0, 1];
  let lo = Math.min(...xs), hi = Math.max(...xs);
  if (fromZero) lo = Math.min(0, lo);
  if (lo === hi) { lo -= 1; hi += 1; }
  const pad = fromZero ? 0 : (hi - lo) * 0.08;
  return [lo - pad, hi + pad * 0.5];
}

interface PartProps { readonly data: ModuleData; readonly size: SizeKey; readonly theme: DesignerPalette; readonly axisFromZero?: boolean; readonly colorBy?: string; readonly trendLine?: boolean }

function Plot({ children, minHeight = 24 }: { children: (box: { width: number; height: number }) => React.ReactNode; minHeight?: number }) {
  const [box, onLayout] = useBox();
  return <View style={{ flex: 1, minHeight, marginTop: 8 }} onLayout={onLayout}>
    {box.width > 0 && box.height > 0 ? <Svg width={box.width} height={box.height}>{children(box)}</Svg> : null}
  </View>;
}

const seriesOf = (data: ModuleData): readonly (readonly SeriesPoint[])[] =>
  data.shape === "period_series" ? data.series : data.shape === "value" && data.trend ? [data.trend] : [];

/** Split a series at gaps: nulls break the line, never zero. */
function segments(points: readonly SeriesPoint[], x: (i: number) => number, y: (v: number) => number): string[] {
  const out: string[] = [];
  let current: string[] = [];
  points.forEach((point, index) => {
    if (point.value === null) { if (current.length) out.push(current.join(" ")); current = []; }
    else current.push(`${x(index).toFixed(1)},${y(point.value).toFixed(1)}`);
  });
  if (current.length) out.push(current.join(" "));
  return out;
}

function LineChart({ data, theme, size, axisFromZero, cumulative = false }: PartProps & { cumulative?: boolean }) {
  let series = seriesOf(data);
  if (cumulative) series = series.map((points) => { let sum = 0; return points.map((point) => ({ ...point, value: point.value === null ? null : (sum += point.value) })); });
  const goal = data.shape === "period_series" ? data.goal : undefined;
  const labels = size === "L" || size === "XL";
  return <Plot>{({ width, height }) => {
    const left = labels ? 26 : 0, bottom = labels ? 14 : 2;
    const all = series.flatMap((points) => points.map((point) => point.value));
    const [lo, hi] = extent(all, axisFromZero || cumulative, goal !== undefined ? [goal] : []);
    const n = Math.max(1, (series[0]?.length ?? 1) - 1);
    const x = (i: number) => left + 4 + ((width - left - 8) * i) / n;
    const y = (v: number) => (height - bottom) - ((v - lo) / (hi - lo)) * (height - bottom - 6);
    const colors = theme.series;
    return <G>
      <Line x1={left} y1={height - bottom} x2={width} y2={height - bottom} stroke={theme.control} strokeWidth={1} />
      {labels ? [0.5, 1].map((f) => <Line key={f} x1={left} x2={width} y1={y(lo + (hi - lo) * f * 0.92)} y2={y(lo + (hi - lo) * f * 0.92)} stroke={theme.divider} strokeWidth={1} />) : null}
      {labels ? [0, 0.5, 1].map((f) => <SvgText key={f} x={0} y={y(lo + (hi - lo) * f * 0.92) + 3} fontSize={9} fontFamily={designerFonts.regular} fill={theme.muted}>{fmt(lo + (hi - lo) * f * 0.92)}</SvgText>) : null}
      {cumulative && series[0] ? segments(series[0], x, y).map((points, index) => {
        const coords = points.split(" ");
        return <Path key={`a${index}`} d={`M${coords[0]} L${coords.join(" L")} V${height - bottom} H${coords[0]!.split(",")[0]} Z`} fill={theme.fillSoft} />;
      }) : null}
      {goal !== undefined ? <Line x1={left} x2={width} y1={cumulative ? height - bottom : y(goal)} y2={y(goal)} stroke={theme.reference} strokeDasharray="4 3" strokeWidth={1.4} /> : null}
      {series.map((points, s) => <G key={s}>
        {segments(points, x, y).map((pts, index) => <Polyline key={index} points={pts} fill="none" stroke={colors[s] ?? theme.reference} strokeWidth={s === 0 ? 2 : 1.6} />)}
        {points.length <= 14 ? points.map((point, index) => point.value === null ? null : <Circle key={index} cx={x(index)} cy={y(point.value)} r={point.partial ? 2.6 : 3} fill={point.partial ? theme.surface : colors[s] ?? theme.reference} stroke={colors[s] ?? theme.reference} strokeWidth={point.partial ? 1.2 : 0} strokeDasharray={point.partial ? "2 1.5" : undefined} />) : null}
      </G>)}
      {labels && series[0] ? series[0].map((point, index) => (series[0]!.length <= 8 || index % Math.ceil(series[0]!.length / 6) === 0) ? <SvgText key={index} x={x(index)} textAnchor={index === 0 ? "start" : index === series[0]!.length - 1 ? "end" : "middle"} y={height - 2} fontSize={9} fontFamily={designerFonts.regular} fill={theme.muted}>{point.label}</SvgText> : null) : null}
    </G>;
  }}</Plot>;
}

function Bars({ data, theme, size, axisFromZero = true }: PartProps) {
  const points = seriesOf(data)[0] ?? [];
  const labels = size === "L" || size === "XL";
  return <Plot>{({ width, height }) => {
    const bottom = labels ? 14 : 1;
    const [, hi] = extent(points.map((p) => p.value), axisFromZero);
    const slot = width / Math.max(1, points.length);
    const w = Math.max(2, slot * 0.66);
    return <G>
      <Line x1={0} y1={height - bottom} x2={width} y2={height - bottom} stroke={theme.control} strokeWidth={1} />
      {points.map((point, index) => {
        if (point.value === null) return null;
        const h = Math.max(point.value > 0 ? 1 : 0, (point.value / hi) * (height - bottom - 4));
        const x = index * slot + (slot - w) / 2;
        return point.partial
          ? <Rect key={index} x={x + 0.5} y={height - bottom - h} width={w - 1} height={h} fill="none" stroke={theme.accent} strokeDasharray="3 2" strokeWidth={1} />
          : <Rect key={index} x={x} y={height - bottom - h} width={w} height={h} fill={theme.accent} />;
      })}
      {labels ? points.map((point, index) => (points.length <= 8 || index % Math.ceil(points.length / 6) === 0) ? <SvgText key={index} x={index === points.length - 1 ? index * slot + slot : index * slot + 1} textAnchor={index === points.length - 1 ? "end" : "start"} y={height - 2} fontSize={9} fontFamily={designerFonts.regular} fill={theme.muted}>{point.label}</SvgText> : null) : null}
    </G>;
  }}</Plot>;
}

function Sparkline({ points: all, theme }: { points: readonly SeriesPoint[]; theme: DesignerPalette }) {
  // A sparkline has no room to mark a partial period, so it leaves the unfinished one out.
  const points = all.filter((point) => !point.partial);
  return <Plot minHeight={24}>{({ width, height }) => {
    const [lo, hi] = extent(points.map((p) => p.value));
    const n = Math.max(1, points.length - 1);
    return <G>{segments(points, (i) => (width * i) / n, (v) => height - 2 - ((v - lo) / (hi - lo)) * (height - 4)).map((pts, index) => <Polyline key={index} points={pts} fill="none" stroke={theme.accent} strokeWidth={1.6} />)}</G>;
  }}</Plot>;
}

function Zones({ data, theme }: PartProps) {
  if (data.shape !== "distribution") return null;
  const total = data.bins.reduce((sum, bin) => sum + bin.value, 0) || 1;
  const ramp = theme.ramp.slice(1);
  return <View style={{ flex: 1, justifyContent: "center", gap: 6 }}>
    <Plot minHeight={14}>{({ width, height }) => {
      let x = 0;
      return <G>{data.bins.map((bin, index) => { const w = (bin.value / total) * width; const rect = <Rect key={index} x={x} y={0} width={Math.max(0, w)} height={Math.min(height, 18)} fill={ramp[Math.min(index, ramp.length - 1)]!} />; x += w; return rect; })}</G>;
    }}</Plot>
    <T size={10.5} color={theme.muted}>{data.bins.map((bin) => `${bin.label} ${Math.round((bin.value / total) * 100)}%`).join(" · ")}</T>
  </View>;
}

function Histogram({ data, theme }: PartProps) {
  if (data.shape !== "distribution") return null;
  return <Bars data={{ shape: "period_series", series: [data.bins.map((bin, index) => ({ key: String(index), label: bin.label, value: bin.value }))] }} theme={theme} size="W" />;
}

function RangePart({ data, theme }: PartProps) {
  if (data.shape !== "distribution" || !data.summary) return null;
  const { min, q1, median, q3, max } = data.summary;
  return <View style={{ flex: 1 }}>
    <Plot minHeight={18}>{({ width, height }) => {
      const span = max - min || 1, x = (v: number) => 4 + ((v - min) / span) * (width - 8), cy = height / 2;
      return <G>
        <Line x1={x(min)} x2={x(max)} y1={cy} y2={cy} stroke={theme.muted} strokeWidth={1} />
        <Rect x={x(q1)} y={cy - 8} width={Math.max(2, x(q3) - x(q1))} height={16} fill={theme.fillSoft} stroke={theme.accent} strokeWidth={1} />
        <Line x1={x(median)} x2={x(median)} y1={cy - 8} y2={cy + 8} stroke={theme.accent} strokeWidth={2} />
      </G>;
    }}</Plot>
    <T size={10.5} color={theme.muted}>{fmt(min)} · {fmt(median)} · {fmt(max)}{data.unit ? ` ${data.unit}` : ""}</T>
  </View>;
}

function Scatter({ data, theme, colorBy, trendLine, axisFromZero }: PartProps) {
  if (data.shape !== "pair_per_session") return null;
  const { points } = data;
  return <Plot>{({ width, height }) => {
    const left = 24, bottom = 14;
    const [xlo, xhi] = extent(points.map((p) => p.x), axisFromZero), [ylo, yhi] = extent(points.map((p) => p.y), axisFromZero);
    const x = (v: number) => left + ((v - xlo) / (xhi - xlo)) * (width - left - 6);
    const y = (v: number) => height - bottom - ((v - ylo) / (yhi - ylo)) * (height - bottom - 6);
    const months = [...new Set(points.map((p) => p.month))].sort((a, b) => a - b);
    const ramp = theme.ramp.slice(1);
    const color = (month: number) => colorBy === "month" && months.length > 1 ? ramp[Math.round((months.indexOf(month) / (months.length - 1)) * (ramp.length - 1))]! : theme.accent;
    let trend: React.ReactNode = null;
    if (trendLine && points.length >= 3) {
      const n = points.length, mx = points.reduce((s, p) => s + p.x, 0) / n, my = points.reduce((s, p) => s + p.y, 0) / n;
      const den = points.reduce((s, p) => s + (p.x - mx) ** 2, 0);
      if (den > 0) { const b = points.reduce((s, p) => s + (p.x - mx) * (p.y - my), 0) / den, a = my - b * mx; trend = <Line x1={x(xlo)} y1={y(a + b * xlo)} x2={x(xhi)} y2={y(a + b * xhi)} stroke={theme.reference} strokeDasharray="4 3" strokeWidth={1.4} />; }
    }
    return <G>
      <Line x1={left} y1={height - bottom} x2={width} y2={height - bottom} stroke={theme.control} />
      <Line x1={left} y1={0} x2={left} y2={height - bottom} stroke={theme.control} />
      <SvgText x={0} y={10} fontSize={9} fontFamily={designerFonts.regular} fill={theme.muted}>{fmt(yhi)}</SvgText>
      <SvgText x={0} y={height - bottom} fontSize={9} fontFamily={designerFonts.regular} fill={theme.muted}>{fmt(ylo)}</SvgText>
      <SvgText x={left} y={height - 2} fontSize={9} fontFamily={designerFonts.regular} fill={theme.muted}>{fmt(xlo)}{data.xUnit ? ` ${data.xUnit}` : ""}</SvgText>
      <SvgText x={width} textAnchor="end" y={height - 2} fontSize={9} fontFamily={designerFonts.regular} fill={theme.muted}>{fmt(xhi)}</SvgText>
      {points.map((p, index) => <Circle key={index} cx={x(p.x)} cy={y(p.y)} r={3} fill={color(p.month)} />)}
      {trend}
    </G>;
  }}</Plot>;
}

function Calendar({ data, theme }: PartProps) {
  const days = data.shape === "categorical" ? data.days ?? [] : seriesOf(data)[0] ?? [];
  const recent = days.slice(-84);
  return <Plot>{({ width, height }) => {
    const weeks = Math.ceil(recent.length / 7) || 1;
    const cell = Math.max(3, Math.min((width - weeks * 2) / weeks, (height - 14) / 7));
    const max = Math.max(1, ...recent.map((d) => d.value ?? 0));
    return <G>{recent.map((day, index) => {
      const col = Math.floor(index / 7), row = index % 7;
      const shade = day.value === null || day.value === 0 ? theme.disabledBg : theme.ramp[Math.min(4, 1 + Math.floor(((day.value ?? 0) / max) * 3.99))]!;
      return <Rect key={day.key} x={col * (cell + 2)} y={row * (cell + 2)} width={cell} height={cell} rx={2} fill={shade} />;
    })}</G>;
  }}</Plot>;
}

function Table({ data, theme, size }: PartProps) {
  const rows: { label: string; value: string }[] =
    data.shape === "categorical" ? data.rows.map((row) => ({ label: row.label, value: fmt(row.value) }))
    : data.shape === "distribution" ? data.bins.map((bin) => ({ label: bin.label, value: fmt(bin.value) }))
    : data.shape === "period_series" ? (data.series[0] ?? []).filter((p) => p.value !== null).slice(-8).reverse().map((p) => ({ label: p.label, value: fmt(p.value) + (data.unit ? ` ${data.unit}` : "") }))
    : data.shape === "value" ? [{ label: "Value", value: fmt(data.value) }, { label: "Previous", value: fmt(data.previous) }]
    : [];
  const limit = size === "W" ? 2 : 6;
  return <View style={{ marginTop: 6 }}>{rows.slice(0, limit).map((row, index) => <View key={row.label + index} style={{ flexDirection: "row", justifyContent: "space-between", paddingVertical: 3, borderTopWidth: index ? 1 : 0, borderColor: theme.divider }}>
    <T size={12} numberOfLines={1} style={{ flex: 1 }}>{row.label}</T><T size={12} weight={500}>{row.value}</T>
  </View>)}{!rows.length ? <T size={11} color={theme.muted}>No rows yet</T> : null}</View>;
}

function NotesTags({ data, theme }: PartProps) {
  if (data.shape !== "categorical") return null;
  return <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4, marginTop: 6 }}>
    {data.rows.slice(0, 8).map((row) => <View key={row.label} style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, backgroundColor: theme.accentSoft }}><T size={11} color={theme.accentPressed}>{row.label} · {fmt(row.value)}</T></View>)}
    {!data.rows.length ? <T size={11} color={theme.muted}>No tags in this period</T> : null}
  </View>;
}

function GoalRing({ data, theme, size }: PartProps) {
  const value = data.shape === "value" ? data.value ?? 0 : 0;
  const goal = data.shape === "value" ? data.goal ?? 1 : 1;
  const ratio = Math.max(0, Math.min(1, value / goal));
  const unit = data.shape === "value" ? data.unit ?? "" : "";
  return <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 10, marginTop: 4 }}>
    <View style={{ width: size === "S" ? 44 : 50, height: size === "S" ? 44 : 50 }}><Plot minHeight={40}>{({ width }) => {
      const r = width / 2 - 4, c = width / 2, angle = ratio * Math.PI * 2 - Math.PI / 2;
      const large = ratio > 0.5 ? 1 : 0;
      return <G>
        <Circle cx={c} cy={c} r={r} fill="none" stroke={theme.accentSoft} strokeWidth={6} />
        {ratio >= 0.999 ? <Circle cx={c} cy={c} r={r} fill="none" stroke={theme.accent} strokeWidth={6} /> : ratio > 0 ? <Path d={`M${c} ${c - r} A${r} ${r} 0 ${large} 1 ${c + r * Math.cos(angle)} ${c + r * Math.sin(angle)}`} fill="none" stroke={theme.accent} strokeWidth={6} /> : null}
      </G>;
    }}</Plot></View>
    <T size={12}>{fmt(value)}/{fmt(goal)}{unit ? ` ${unit}` : ""}</T>
  </View>;
}

function Compare({ data, theme, size }: PartProps) {
  if (data.shape !== "value") return null;
  const unit = data.unit ? ` ${data.unit}` : "";
  if (size === "T") return <View style={{ marginTop: 10 }}>
    <T size={11} color={theme.muted}>Current</T><T size={24} weight={500}>{fmt(data.value)}{unit}</T>
    <T size={11} color={theme.muted} style={{ marginTop: 6 }}>Previous</T><T size={24} weight={500} color={theme.inkMid}>{fmt(data.previous)}{unit}</T>
  </View>;
  const max = Math.max(data.value ?? 0, data.previous ?? 0, 1);
  return <View style={{ marginTop: 8, gap: 6 }}>
    {[{ label: "Current", value: data.value, color: theme.accent }, { label: "Previous", value: data.previous ?? null, color: theme.seriesSoft }].map((row) => <View key={row.label} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <View style={{ height: 10, borderRadius: 2, width: `${Math.max(2, ((row.value ?? 0) / max) * 62)}%`, backgroundColor: row.color }} />
      <T size={11} color={theme.muted}>{row.label} {fmt(row.value)}{unit}</T>
    </View>)}
  </View>;
}

export function ComingSoon({ label, theme }: { label: string; theme: DesignerPalette }) {
  return <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}><T size={11} color={theme.muted}>{label} · coming soon</T></View>;
}

/** Headline value (③ in module anatomy), when the visual has one. */
export function headline(data: ModuleData, visual: VisualId): { value: string; unit?: string; note?: string } | null {
  if (data.shape === "value") {
    if (visual === "stat_change") {
      const delta = data.value !== null && data.previous !== null && data.previous !== undefined ? data.value - data.previous : null;
      return { value: fmt(data.value), unit: data.unit, note: delta === null ? "No previous window" : `${delta >= 0 ? "▲" : "▼"} ${fmt(Math.abs(delta))}${data.unit ? ` ${data.unit}` : ""} vs previous` };
    }
    if (visual === "stat" || visual === "stat_trend") return { value: fmt(data.value), unit: data.unit };
    return null;
  }
  if (data.shape === "period_series" && visual === "stat_trend") return { value: fmt(data.headline), unit: data.unit };
  return null;
}

/** The visual (④). */
export function Visual({ visual, data, size, axisFromZero, colorBy, trendLine }: { visual: VisualId; data: ModuleData; size: SizeKey; axisFromZero?: boolean; colorBy?: string; trendLine?: boolean }) {
  const theme = useDesignerTheme();
  const props: PartProps = { data, size, theme, axisFromZero, colorBy, trendLine };
  if (data.shape === "unsupported") return <View style={{ flex: 1, justifyContent: "center" }}><T size={11} color={theme.muted}>{data.reason}</T></View>;
  switch (visual) {
    case "stat": case "stat_change": return null;
    case "stat_trend": { const points = seriesOf(data)[0]; return points ? <Sparkline points={points} theme={theme} /> : null; }
    case "line": return <LineChart {...props} />;
    case "rolling_mean": return <LineChart {...props} />;
    case "cumulative": return <LineChart {...props} cumulative />;
    case "bars": return <Bars {...props} axisFromZero />;
    case "zones": return <Zones {...props} />;
    case "histogram": return <Histogram {...props} />;
    case "range": return <RangePart {...props} />;
    case "scatter": return <Scatter {...props} />;
    case "calendar": return <Calendar {...props} />;
    case "table": return <Table {...props} />;
    case "notes_tags": return <NotesTags {...props} />;
    case "goal_ring": return <GoalRing {...props} />;
    case "compare": return <Compare {...props} />;
    default: return <ComingSoon label={visual.replace(/_/g, " ")} theme={theme} />;
  }
}
