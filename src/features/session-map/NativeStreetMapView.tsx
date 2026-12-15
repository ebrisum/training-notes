import React, { useEffect, useMemo, useRef } from "react";
import { Linking, StyleSheet, View } from "react-native";
import { Camera, GeoJSONSource, Layer, Map, type CameraRef, type MapRef } from "@maplibre/maplibre-react-native";
import { Button, Text, tokens, useTheme } from "../../design-system";
import { nearestSessionMapPoint, sessionMapGeometry } from "../../domain/sessionMap";
import type { StreetMapProps } from "./StreetMap.types";
const padding = { top: tokens.space.xl, right: tokens.space.xl, bottom: tokens.space.xl, left: tokens.space.xl };

/** The SDK requests only public map resources; the route stays a local GeoJSON source. */
export function NativeStreetMapView({ route, plannedRoute, expanded = false, selected, onSelect, onError }: StreetMapProps) {
  const theme = useTheme();
  const camera = useRef<CameraRef>(null), map = useRef<MapRef>(null);
  const loaded = useRef(false);
  useEffect(() => {
    const timer = setTimeout(() => { if (!loaded.current) onError(); }, 15_000);
    return () => clearTimeout(timer);
  }, [onError]);
  const geometry = useMemo(() => ({ actual: route.points.length ? sessionMapGeometry(route) : null,
    planned: plannedRoute?.points.length ? sessionMapGeometry(plannedRoute) : null,
    bounds: sessionMapGeometry({ points: [...route.points, ...(plannedRoute?.points.map((point, index) => index ? point : { ...point, gapBefore: true }) ?? [])], distanceMeters: null, elapsedSeconds: 0 }).bounds }), [route, plannedRoute]);
  const point = route.points[selected];
  const cursor = useMemo(() => ({ type: "FeatureCollection" as const, features: point ? [{ type: "Feature" as const, properties: {}, geometry: { type: "Point" as const, coordinates: [point.longitude, point.latitude] } }] : [] }), [point]);
  const endpoints = useMemo(() => { const display = route.points.length ? route : plannedRoute; return { type: "FeatureCollection" as const, features: display?.points.length ? [display.points[0]!, display.points.at(-1)!].map((sample, index) => ({ type: "Feature" as const, properties: { label: index ? "F" : "S" }, geometry: { type: "Point" as const, coordinates: [sample.longitude, sample.latitude] } })) : [] }; }, [route, plannedRoute]);
  useEffect(() => { if (point) camera.current?.easeTo({ center: [point.longitude, point.latitude], duration: 0 }); }, [point]);
  const fit = () => camera.current?.fitBounds(geometry.bounds, { padding, duration: 0 });
  async function zoom(delta: number) { try { const current = await map.current?.getZoom(); if (current !== undefined) camera.current?.zoomTo(Math.max(1, Math.min(19, current + delta)), { duration: 0 }); } catch { onError(); } }
  async function pan(x: number, y: number) {
    try { const state = await map.current?.getViewState(); if (state) camera.current?.easeTo({ center: [state.center[0] + x * (state.bounds[2] - state.bounds[0]) / 4, Math.max(-85, Math.min(85, state.center[1] + y * (state.bounds[3] - state.bounds[1]) / 4))], duration: 0 }); } catch { onError(); }
  }
  return <View style={styles.container}>
    <Text variant="caption" muted>STREETS · ONLINE TILES</Text>
    <View style={[styles.viewport, { height: tokens.layout.recordingTraceHeight * (expanded ? 3 : 2) }]}><Map ref={map} style={StyleSheet.absoluteFill} mapStyle="https://tiles.openfreemap.org/styles/positron" attribution logo={false} touchRotate={false} touchPitch={false} androidView="texture" onDidFinishLoadingMap={() => { if (!loaded.current) { loaded.current = true; fit(); } }} onDidFailLoadingMap={onError} onPress={event => { if (route.points.length) onSelect(nearestSessionMapPoint(route, event.nativeEvent.lngLat[0], event.nativeEvent.lngLat[1])); }}>
      <Camera ref={camera} initialViewState={{ bounds: geometry.bounds, padding }} minZoom={1} maxZoom={19} />
      {geometry.planned ? <GeoJSONSource id="planned-route" data={geometry.planned.data}><Layer id="planned-route-line" type="line" layout={{ "line-cap": "round", "line-join": "round" }} paint={{ "line-color": theme.secondaryText, "line-width": tokens.layout.stroke, "line-dasharray": [tokens.space.xs, tokens.space.xs] }} /></GeoJSONSource> : null}
      {geometry.actual ? <GeoJSONSource id="session-route" data={geometry.actual.data}><Layer id="session-route-line" type="line" layout={{ "line-cap": "round", "line-join": "round" }} paint={{ "line-color": theme.forest, "line-width": tokens.space.xs }} /></GeoJSONSource> : null}
      <GeoJSONSource id="session-endpoints" data={endpoints}><Layer id="session-endpoint-dots" type="circle" paint={{ "circle-radius": tokens.space.xs, "circle-color": theme.surface, "circle-stroke-color": theme.forest, "circle-stroke-width": tokens.layout.stroke }} /><Layer id="session-endpoint-labels" type="symbol" layout={{ "text-field": ["get", "label"], "text-size": tokens.size.caption, "text-offset": [0, tokens.layout.stroke] }} paint={{ "text-color": theme.ink }} /></GeoJSONSource>
      <GeoJSONSource id="session-cursor" data={cursor}><Layer id="session-selected-point" type="circle" paint={{ "circle-radius": tokens.space.sm, "circle-color": theme.forest, "circle-stroke-color": theme.surface, "circle-stroke-width": tokens.layout.stroke }} /></GeoJSONSource>
    </Map></View>
    <View style={styles.controls}><Button label="Zoom in" secondary onPress={() => void zoom(1)} /><Button label="Zoom out" secondary onPress={() => void zoom(-1)} /><Button label="Fit route" secondary onPress={fit} /></View>
    <View style={styles.controls}><Button label="Pan left" secondary onPress={() => void pan(-1, 0)} /><Button label="Pan right" secondary onPress={() => void pan(1, 0)} /><Button label="Pan up" secondary onPress={() => void pan(0, 1)} /><Button label="Pan down" secondary onPress={() => void pan(0, -1)} /></View>
    <Text variant="small" muted>OpenFreeMap · © OpenMapTiles · Data from <Text variant="small" accessibilityRole="link" onPress={() => void Linking.openURL("https://www.openstreetmap.org/copyright")}>OpenStreetMap contributors</Text></Text>
  </View>;
}
const styles = StyleSheet.create({ container: { gap: tokens.space.md }, viewport: { overflow: "hidden", borderRadius: tokens.radius.button }, controls: { flexDirection: "row", flexWrap: "wrap", gap: tokens.space.sm } });
