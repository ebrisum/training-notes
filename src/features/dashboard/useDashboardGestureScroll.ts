import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
} from "react";
import { AppState } from "react-native";
import { useFocusEffect } from "expo-router";
import type {
  LayoutChangeEvent,
  NativeScrollEvent,
  NativeSyntheticEvent,
  ScrollView,
} from "react-native";
import { tokens } from "../../design-system";

export interface WidgetGestureViewport {
  start(): number;
  offset(): number;
  follow(pageY: number): void;
  stop(): void;
}

export function useDashboardGestureScroll() {
  const ref = useRef<ComponentRef<typeof ScrollView>>(null);
  const position = useRef({
    offset: 0,
    top: 0,
    height: 0,
    content: 0,
    locked: false,
  });
  const [locked, setLocked] = useState(false);
  const [focused, setFocused] = useState(false);
  const [appState, setAppState] = useState(() => AppState.currentState);
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );
  useEffect(() => {
    const subscription = AppState.addEventListener("change", setAppState);
    return () => subscription.remove();
  }, []);
  const viewport = useMemo<WidgetGestureViewport>(
    () => ({
      start() {
        position.current.locked = true;
        setLocked(true);
        ref.current?.measureInWindow((_x, y, _width, height) => {
          position.current.top = y;
          position.current.height = height;
        });
        return position.current.offset;
      },
      offset: () => position.current.offset,
      follow(pageY) {
        const state = position.current;
        if (!state.locked || state.height <= tokens.layout.target * 2) return;
        const edge = tokens.layout.target;
        const topDelta = Math.max(0, edge - (pageY - state.top));
        const bottomDelta = Math.max(
          0,
          edge - (state.top + state.height - pageY),
        );
        const distance = Math.max(
          -edge,
          Math.min(edge, bottomDelta - topDelta),
        );
        if (!distance) return;
        const next = Math.max(
          0,
          Math.min(state.content - state.height, state.offset + distance / 2),
        );
        if (Math.abs(next - state.offset) >= 1)
          ref.current?.scrollTo({ y: next, animated: false });
      },
      stop() {
        if (!position.current.locked) return;
        position.current.locked = false;
        setLocked(false);
      },
    }),
    [],
  );
  return {
    viewport,
    canGesture: focused && appState !== "inactive" && appState !== "background",
    scrollViewProps: {
      ref,
      scrollEnabled: !locked,
      scrollEventThrottle: 16,
      onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => {
        position.current.offset = event.nativeEvent.contentOffset.y;
      },
      onLayout: (event: LayoutChangeEvent) => {
        position.current.height = event.nativeEvent.layout.height;
      },
      onContentSizeChange: (_width: number, height: number) => {
        position.current.content = height;
      },
    },
  };
}
