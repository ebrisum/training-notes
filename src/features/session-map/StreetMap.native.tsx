import React, { lazy, Suspense, useEffect } from "react";
import { Text } from "../../design-system";
import type { StreetMapProps } from "./StreetMap.types";

export const streetMapAvailable = true;

function UnavailableStreetMap({ onError }: StreetMapProps) {
  useEffect(() => { onError(); }, [onError]);
  return <Text>Street maps are unavailable in this build. Returning to the offline route.</Text>;
}

// Do not initialize the optional native map SDK until the user selects Show streets.
const NativeStreetMap = lazy(() => import("./NativeStreetMapView")
  .then(module => ({ default: module.NativeStreetMapView }))
  .catch(() => ({ default: UnavailableStreetMap })));

export function StreetMap(props: StreetMapProps) {
  return <Suspense fallback={<Text muted>Opening street map…</Text>}><NativeStreetMap {...props} /></Suspense>;
}
