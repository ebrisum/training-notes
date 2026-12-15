import React from "react";
import { Text } from "../../design-system";
import type { StreetMapProps } from "./StreetMap.types";
export const streetMapAvailable = false;
export function StreetMap(_props: StreetMapProps) {
  return <Text>Street maps require an iOS or Android development build. The offline route remains available.</Text>;
}
