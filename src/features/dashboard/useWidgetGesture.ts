import { useEffect, useState } from "react";
import { PanResponder } from "react-native";
import { tokens } from "../../design-system";
import type { WidgetGestureViewport } from "./useDashboardGestureScroll";

interface WidgetGestureEvents {
  begin(): boolean;
  update(dx: number, dy: number): void;
  end(commit: boolean): void;
}

export function useWidgetGesture(
  enabled: boolean,
  hold: boolean,
  viewport: WidgetGestureViewport | undefined,
  events: WidgetGestureEvents,
) {
  const [responder] = useState(() => {
    let settings = { enabled, hold, events };
    let currentViewport = viewport;
    let holdTimer: ReturnType<typeof setTimeout> | undefined;
    let scrollTimer: ReturnType<typeof setInterval> | undefined;
    let active: WidgetGestureEvents | undefined;
    let activeViewport: WidgetGestureViewport | undefined;
    let dx = 0;
    let dy = 0;
    let pageY = 0;
    let startOffset = 0;

    const update = () =>
      active?.update(dx, dy + (activeViewport?.offset() ?? 0) - startOffset);
    const finish = (commit: boolean) => {
      clearTimeout(holdTimer);
      clearInterval(scrollTimer);
      const started = active;
      active = undefined;
      if (started) {
        activeViewport?.stop();
        activeViewport = undefined;
        started.end(commit);
      }
    };

    function begin() {
      if (!settings.enabled || !settings.events.begin()) return;
      active = settings.events;
      activeViewport = currentViewport;
      startOffset = activeViewport?.start() ?? 0;
      scrollTimer = setInterval(() => {
        activeViewport?.follow(pageY);
        update();
      }, tokens.gesture.edgeScrollMs);
    }

    const { panHandlers } = PanResponder.create({
      onStartShouldSetPanResponder: () => settings.enabled,
      onPanResponderGrant: (event) => {
        finish(false);
        dx = 0;
        dy = 0;
        pageY = event.nativeEvent.pageY;
        if (settings.hold)
          holdTimer = setTimeout(begin, tokens.gesture.widgetHoldMs);
        else begin();
      },
      onPanResponderMove: (event, gesture) => {
        if (event.nativeEvent.touches.length > 1) {
          finish(false);
          return;
        }
        dx = gesture.dx;
        dy = gesture.dy;
        pageY = event.nativeEvent.pageY;
        if (!active && Math.hypot(dx, dy) > tokens.layout.dashboardGestureSlop)
          clearTimeout(holdTimer);
        update();
      },
      onPanResponderTerminationRequest: () => !active,
      onShouldBlockNativeResponder: () => false,
      onPanResponderRelease: () => finish(true),
      onPanResponderTerminate: () => finish(false),
    });

    return {
      panHandlers,
      finish,
      configure(
        next: typeof settings,
        nextViewport: WidgetGestureViewport | undefined,
      ) {
        settings = next;
        currentViewport = nextViewport;
        if (!settings.enabled) finish(false);
      },
    };
  });
  useEffect(() => {
    responder.configure({ enabled, hold, events }, viewport);
  }, [enabled, hold, events, viewport, responder]);
  useEffect(() => () => responder.finish(false), [responder]);
  return responder.panHandlers;
}
