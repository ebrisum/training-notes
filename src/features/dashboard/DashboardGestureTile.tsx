import React from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { MoveDiagonal2 } from "lucide-react-native";
import { tokens, useTheme } from "../../design-system";
import type { WidgetGestureViewport } from "./useDashboardGestureScroll";
import { useWidgetGesture } from "./useWidgetGesture";

export type WidgetGestureMode = "move" | "resize";

export function DashboardGestureTile({
  style,
  children,
  enabled,
  resize,
  viewport,
  begin,
  update,
  end,
}: {
  style: StyleProp<ViewStyle>;
  children: React.ReactNode;
  enabled: boolean;
  resize: boolean;
  viewport?: WidgetGestureViewport;
  begin: (mode: WidgetGestureMode) => boolean;
  update: (dx: number, dy: number) => void;
  end: (commit: boolean) => void;
}) {
  const theme = useTheme();
  const move = useWidgetGesture(enabled, true, viewport, {
    begin: () => begin("move"),
    update,
    end,
  });
  const size = useWidgetGesture(enabled && resize, false, viewport, {
    begin: () => begin("resize"),
    update,
    end,
  });
  return (
    <View style={style} {...move}>
      {children}
      {resize && (
        <View
          accessible={false}
          style={[
            styles.resize,
            { backgroundColor: theme.paper, borderColor: theme.border },
          ]}
          {...size}
        >
          <MoveDiagonal2
            color={theme.forest}
            size={tokens.layout.icon}
            strokeWidth={tokens.layout.stroke}
          />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  resize: {
    position: "absolute",
    right: 0,
    bottom: 0,
    width: tokens.layout.target,
    height: tokens.layout.target,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: tokens.layout.border,
    borderRadius: tokens.radius.button,
  },
});
