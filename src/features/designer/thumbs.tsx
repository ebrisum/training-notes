import React from "react";
import Svg, { Circle, G, Line, Path, Polyline, Rect, Text as SvgText } from "react-native-svg";
import type { VisualId } from "../../contracts/designer";
import type { DesignerPalette } from "../../design-system";

/** Catalogue thumbnails (screens/AddModule.dc.html), drawn from theme tokens only. */
export function Thumb({ id, theme, width = 92, height = 46 }: { id: VisualId; theme: DesignerPalette; width?: number; height?: number }) {
  const a = theme.accent, r = theme.ramp;
  let body: React.ReactNode;
  switch (id) {
    case "stat": body = <><SvgText x={2} y={36} fontSize={30} fill={theme.ink}>52</SvgText><SvgText x={44} y={36} fontSize={10} fill={theme.muted}>ms</SvgText></>; break;
    case "stat_change": body = <><SvgText x={2} y={30} fontSize={24} fill={theme.ink}>30.9</SvgText><SvgText x={2} y={44} fontSize={10} fill={a}>▲ 2.4 h vs prev</SvgText></>; break;
    case "stat_trend": body = <><SvgText x={2} y={22} fontSize={18} fill={theme.ink}>1.48</SvgText><Polyline points="2,40 14,36 26,38 38,30 50,32 62,26 74,24 90,18" fill="none" stroke={a} strokeWidth={2} /></>; break;
    case "goal_ring": body = <><Circle cx={23} cy={23} r={18} fill="none" stroke={theme.accentSoft} strokeWidth={6} /><Path d="M23 5a18 18 0 1 1-17 24" fill="none" stroke={a} strokeWidth={6} /><SvgText x={50} y={28} fontSize={11} fill={theme.ink}>7.5/10 h</SvgText></>; break;
    case "compare": body = <><Rect x={2} y={8} width={70} height={10} rx={2} fill={a} /><Rect x={2} y={26} width={58} height={10} rx={2} fill={theme.seriesSoft} /></>; break;
    case "line": body = <Polyline points="2,38 14,32 26,34 38,24 50,26 62,18 74,20 90,8" fill="none" stroke={a} strokeWidth={2} />; break;
    case "bars": body = <G>{[[4, 20], [17, 14], [30, 24], [43, 10], [56, 16], [69, 6]].map(([x, y]) => <Rect key={x} x={x} y={y} width={9} height={46 - y!} fill={a} />)}<Rect x={82} y={30} width={8} height={16} fill="none" stroke={a} strokeDasharray="2 2" /></G>; break;
    case "rolling_mean": body = <><Polyline points="2,30 12,22 22,34 32,18 42,28 52,14 62,26 72,12 82,22 90,16" fill="none" stroke={theme.seriesSoft} strokeWidth={1.5} /><Polyline points="2,30 22,27 42,24 62,20 90,16" fill="none" stroke={a} strokeWidth={2.2} /></>; break;
    case "cumulative": body = <><Path d="M2 40 14 30 28 33 42 22 56 25 70 14 90 10V46H2Z" fill={theme.fillSoft} /><Polyline points="2,40 14,30 28,33 42,22 56,25 70,14 90,10" fill="none" stroke={a} strokeWidth={2} /></>; break;
    case "zones": body = <G><Rect x={2} y={6} width={20} height={10} fill={r[1]} /><Rect x={22} y={6} width={34} height={10} fill={r[2]} /><Rect x={56} y={6} width={22} height={10} fill={r[3]} /><Rect x={78} y={6} width={12} height={10} fill={r[4]} /><Rect x={2} y={26} width={30} height={10} fill={r[1]} /><Rect x={32} y={26} width={38} height={10} fill={r[2]} /><Rect x={70} y={26} width={20} height={10} fill={r[3]} /></G>; break;
    case "histogram": body = <G>{[[4, 34], [16, 22], [28, 8], [40, 4], [52, 16], [64, 30], [76, 38]].map(([x, y]) => <Rect key={x} x={x} y={y} width={10} height={46 - y!} fill={a} />)}</G>; break;
    case "range": body = <><Line x1={8} y1={23} x2={84} y2={23} stroke={theme.muted} /><Rect x={28} y={14} width={34} height={18} fill={theme.fillSoft} stroke={a} /><Line x1={44} y1={14} x2={44} y2={32} stroke={a} strokeWidth={2} /></>; break;
    case "scatter": body = <G>{[[10, 38], [22, 30], [30, 34], [42, 24], [54, 20], [66, 14], [80, 10]].map(([x, y]) => <Circle key={x} cx={x} cy={y} r={2.5} fill={a} />)}<Line x1={6} y1={40} x2={86} y2={8} stroke={theme.reference} strokeDasharray="3 2" /></G>; break;
    case "session_story": body = <><Polyline points="2,26 30,26 30,14 50,14 50,26 62,26 62,14 90,14" fill="none" stroke={a} strokeWidth={2} /><Polyline points="2,36 30,32 50,28 62,26 90,20" fill="none" stroke={theme.reference} strokeWidth={1.6} /></>; break;
    case "calendar": body = <G>{[1, 0.35, 0.7, 0.2, 1, 0.5, 1, 0.2, 0.8, 0.35, 0.2, 0.6, 1].map((o, i) => <Rect key={i} x={2 + (i % 5) * 12} y={4 + Math.floor(i / 5) * 14} width={10} height={10} rx={2} fill={a} opacity={o} />)}</G>; break;
    case "route_map": body = <><Path d="M8 38C20 10 40 40 54 18s30-8 32-12" fill="none" stroke={a} strokeWidth={2.4} /><Circle cx={8} cy={38} r={3} fill={a} /></>; break;
    case "table": body = <G>{[8, 20, 32].map((y) => <G key={y}><Rect x={2} y={y} width={50} height={6} rx={1} fill={theme.line} /><Rect x={64} y={y} width={26} height={6} rx={1} fill={a} /></G>)}</G>; break;
    case "notes_tags": body = <G>{[[2, 8, 30], [36, 8, 24], [2, 24, 40], [46, 24, 26]].map(([x, y, w]) => <Rect key={`${x}${y}`} x={x} y={y} width={w} height={11} rx={5.5} fill={theme.accentSoft} />)}</G>; break;
    case "best_efforts": body = <><Polyline points="2,10 20,18 40,26 60,32 90,38" fill="none" stroke={a} strokeWidth={2} /><Polyline points="2,14 20,22 40,30 60,36 90,42" fill="none" stroke={a} strokeWidth={1.4} strokeDasharray="3 2" /></>; break;
    case "small_multiples": body = <G>{[0, 1, 2].map((i) => <Polyline key={i} points={`${2 + i * 31},40 ${12 + i * 31},${30 - i * 3} ${22 + i * 31},${34 - i * 4} ${30 + i * 31},${20 - i * 2}`} fill="none" stroke={a} strokeWidth={1.6} />)}</G>; break;
  }
  return <Svg width={width} height={height} viewBox="0 0 92 46">{body}</Svg>;
}
