import React from "react";
import { View } from "react-native";
import Svg, { Circle, Line, Polyline } from "react-native-svg";
import type { MetricPoint } from "../../contracts/metrics";
import { Text, tokens, useTheme } from "../../design-system";

type Props = {
  label: string;
  unit: string;
  points: readonly MetricPoint[];
};

/** A null observation breaks the line while retaining its position in the window. */
export function SeriesPlot({ label, unit, points }: Props) {
  const theme = useTheme();
  const width = 300;
  const height = tokens.layout.dashboardPlot;
  const sorted = [...points].sort(
    (a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt),
  );
  const values = sorted.flatMap((point) =>
    point.value === null ? [] : [point.value],
  );
  if (!values.length)
    return (
      <Text muted variant="small">
        No matching measurements.
      </Text>
    );
  const low = Math.min(...values);
  const high = Math.max(...values);
  const first = Date.parse(sorted[0]!.startedAt);
  const last = Date.parse(sorted.at(-1)!.startedAt);
  const inset = tokens.space.sm;
  const x = (date: string) =>
    first === last
      ? width / 2
      : inset +
        ((Date.parse(date) - first) / (last - first)) * (width - inset * 2);
  const y = (value: number) =>
    high === low
      ? height / 2
      : height - inset - ((value - low) / (high - low)) * (height - inset * 2);
  const segments: string[][] = [[]];
  const marks: { x: number; y: number; key: string }[] = [];
  for (const point of sorted) {
    if (point.value === null) {
      segments.push([]);
      continue;
    }
    const mark = {
      x: x(point.startedAt),
      y: y(point.value),
      key: `${point.sessionId}@${point.revision}`,
    };
    marks.push(mark);
    segments.at(-1)!.push(`${mark.x},${mark.y}`);
  }
  return (
    <View
      accessible
      accessibilityLabel={`${label}, ${values.length} of ${points.length} sessions, ${low} to ${high} ${unit}`}
    >
      <Text muted variant="caption">
        {low.toFixed(1)}–{high.toFixed(1)} {unit}
      </Text>
      <Svg
        width="100%"
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
      >
        <Line
          x1={inset}
          x2={width - inset}
          y1={height - inset}
          y2={height - inset}
          stroke={theme.border}
        />
        {segments
          .filter((items) => items.length > 1)
          .map((items, index) => (
            <Polyline
              key={index}
              points={items.join(" ")}
              fill="none"
              stroke={theme.forest}
              strokeWidth={tokens.layout.stroke}
            />
          ))}
        {marks.map((mark) => (
          <Circle
            key={mark.key}
            cx={mark.x}
            cy={mark.y}
            r={tokens.space.xs / 2}
            fill={theme.forest}
          />
        ))}
      </Svg>
      <Text muted variant="caption">
        {sorted[0]!.startedAt.slice(0, 10)} →{" "}
        {sorted.at(-1)!.startedAt.slice(0, 10)} UTC
      </Text>
    </View>
  );
}
