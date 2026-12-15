import React, { useCallback, useState } from "react";
import { Linking, StyleSheet, View } from "react-native";
import { Button, ChoiceGroup, Divider, FormError, Status, Text, tokens } from "../../design-system";
import { sessionMapDuration } from "../../domain/sessionMap";
import type { SessionMapRoute, SessionTelemetryMetric } from "../../domain/sessionMap";
import { OfflineRouteMap } from "./OfflineRouteMap";
import { RouteTelemetryChart } from "./RouteTelemetryChart";
import { StreetMap, streetMapAvailable } from "./StreetMap";

export interface SessionRoutePanelProps {
  readonly route: SessionMapRoute;
  readonly plannedRoute?: SessionMapRoute | undefined;
  readonly selected?: number;
  readonly onSelect?: (index: number) => void;
  readonly showCharts?: boolean;
  readonly showStreetControls?: boolean;
  readonly title?: string;
}

/** One linked, read-only presentation panel for setup, recording and review. */
export function SessionRoutePanel({ route, plannedRoute, selected, onSelect, showCharts = true, showStreetControls = true, title = "Route & telemetry" }: SessionRoutePanelProps) {
  const [ownedSelection, setOwnedSelection] = useState(0);
  const [streets, setStreets] = useState(false);
  const [streetError, setStreetError] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [metric, setMetric] = useState<SessionTelemetryMetric>("distance");
  const index = Math.max(0, Math.min(route.points.length - 1, selected ?? ownedSelection));
  const point = route.points[index];
  const choose = useCallback((next: number) => { const bounded = Math.max(0, Math.min(route.points.length - 1, next)); setOwnedSelection(bounded); onSelect?.(bounded); }, [onSelect, route.points.length]);
  const fallback = useCallback(() => { setStreets(false); setStreetError(true); }, []);
  const hasMap = !!route.points.length || !!plannedRoute?.points.length;
  return <View style={styles.container}>
    <Text variant="heading" accessibilityRole="header">{title}</Text>
    {!hasMap ? <Status title="No GPS route available" message="Choose a route for a preview, or record outdoors. Indoor time and missing sensor readings are never replaced by sample data." /> : <>
      {!point ? <Text variant="small" muted>Planned route · No recorded timing or telemetry yet.</Text> : <Text variant="small" muted>{route.points.length} GPS points · Gap-aware sampled distance {route.distanceMeters === null ? "—" : `${(route.distanceMeters / 1000).toFixed(2)} km`}</Text>}
      <Text variant="small" muted>S · Start · F · Finish{route.points.length ? " · Solid recorded route" : ""}{plannedRoute?.points.length ? " · Dashed planned route" : ""}</Text>
      {streets && showStreetControls ? <StreetMap route={route} plannedRoute={plannedRoute} expanded={expanded} selected={index} onSelect={choose} onError={fallback} /> : <OfflineRouteMap route={route} plannedRoute={plannedRoute} expanded={expanded} selected={index} onSelect={choose} />}
      <Button label={expanded ? "Collapse route" : "Expand route"} secondary onPress={() => setExpanded(value => !value)} />
      <FormError message={streetError ? "Street tiles could not load. The offline route and timeline remain available." : null} />
      {showStreetControls && streetMapAvailable ? <>
        {!streets ? <Text variant="small" muted>Show streets requests OpenFreeMap tiles for the visible area, revealing that area and your IP address. Your GPX file and notes are not uploaded.</Text> : null}
        <Button label={streets ? "Return to offline route" : "Show streets"} secondary onPress={() => { setStreetError(false); setStreets(value => !value); }} />
      </> : null}
      {point && showCharts ? <>
        <Divider /><ChoiceGroup label="Route telemetry" value={metric} onChange={setMetric} options={[{ value: "distance", label: "Distance" }, { value: "speed", label: "GPS speed" }]} />
        <RouteTelemetryChart route={route} selected={index} onSelect={choose} metric={metric} />
        <Text accessibilityLiveRegion="polite">{sessionMapDuration(point.elapsedSeconds)} elapsed · {(point.distanceMeters / 1000).toFixed(2)} km along sampled route</Text>
        <Text variant="small" muted>Point {index + 1} of {route.points.length}{point.gapBefore && index > 0 ? " · Pause or GPS gap before this point" : ""}</Text>
        <View style={styles.controls}><Button label="Previous point" disabled={index === 0} secondary onPress={() => choose(index - 1)} /><Button label="Next point" disabled={index === route.points.length - 1} secondary onPress={() => choose(index + 1)} /></View>
        <Text variant="small" muted>GPS speed is derived only between valid timestamped coordinates. Heart rate, power, cadence and elevation are not invented.</Text>
      </> : null}
      {streets ? <Text variant="small" accessibilityRole="link" onPress={() => void Linking.openURL("https://openfreemap.org/")}>Map provider: OpenFreeMap</Text> : null}
    </>}
  </View>;
}
const styles = StyleSheet.create({ container: { gap: tokens.space.md }, controls: { flexDirection: "row", flexWrap: "wrap", gap: tokens.space.sm } });
