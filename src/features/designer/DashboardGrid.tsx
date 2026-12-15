import React, { useLayoutEffect, useMemo, useRef, useState } from "react";
import { PanResponder, Pressable, View } from "react-native";
import type { DashboardScope, Draft, ModuleRef, ModuleState, SizeKey } from "../../contracts/designer";
import { designerTokens, useDesignerTheme } from "../../design-system";
import { GRID, packModules, sizeDims, snapSize, visualDef, type FormFactor } from "../../domain/designer";
import { ModuleCard } from "./ModuleCard";
import { PlusIcon, Sparkle, T } from "./ui";

export interface GridProps {
  readonly modules: readonly ModuleRef[];
  readonly scope: DashboardScope;
  readonly form: FormFactor;
  readonly width: number;
  readonly editing: boolean;
  readonly selectedId: string | null;
  readonly drafts?: readonly Draft[];
  readonly stateOf: (module: ModuleRef, scope: DashboardScope) => ModuleState | undefined;
  readonly onSelect?: (id: string) => void;
  readonly onReorder?: (id: string, toIndex: number) => void;
  readonly onResize?: (id: string, size: SizeKey) => void;
  readonly onAdd?: () => void;
  readonly onReviewDraft?: (draft: Draft) => void;
  readonly onFix?: (module: ModuleRef) => void;
  readonly onRemove?: (module: ModuleRef) => void;
  readonly onDragActive?: (active: boolean) => void;
  readonly freeLabel?: (cols: number, rows: number) => string;
}

const allowedSizes = (module: ModuleRef): readonly SizeKey[] => module.recipe ? visualDef(module.recipe.visual.type).sizes : ["L", "XL"];

/** Ordered list → dense grid (2 columns phone, 4 tablet, rows of 84 px). */
export function DashboardGrid(props: GridProps) {
  const { modules, scope, form, width, editing, selectedId, drafts = [], stateOf } = props;
  const theme = useDesignerTheme();
  const grid = GRID[form];
  const visible = useMemo(() => modules.filter((module) => editing || !(module.recipe?.empty === "hide" && stateOf(module, scope)?.kind === "no_data")), [modules, editing, stateOf, scope]);
  const [resizePreview, setResizePreview] = useState<{ id: string; size: SizeKey } | null>(null);
  const shown = useMemo(() => resizePreview ? visible.map((m) => m.id === resizePreview.id ? { ...m, size: resizePreview.size } : m) : visible, [visible, resizePreview]);
  const reserve = useMemo(() => drafts.map((draft) => ({ id: `draft:${draft.id}`, size: (form === "tablet" && draft.module ? draft.module.size : "W") as SizeKey })), [drafts, form]);
  const packed = useMemo(() => packModules(shown, form, reserve), [shown, form, reserve]);
  const colWidth = (width - grid.gap * (grid.columns - 1)) / grid.columns;
  const rect = (col: number, row: number, cols: number, rows: number) => ({ left: col * (colWidth + grid.gap), top: row * (grid.rowHeight + grid.gap), width: cols * colWidth + (cols - 1) * grid.gap, height: rows * grid.rowHeight + (rows - 1) * grid.gap });

  // Drag to reorder: hold a module, then move it over another module's slot.
  const [drag, setDrag] = useState<{ id: string; target: number } | null>(null);
  const origin = useRef({ x: 0, y: 0 });
  const container = useRef<React.ComponentRef<typeof View>>(null);
  const dragRef = useRef(drag);
  const placedRef = useRef(packed.placed);
  useLayoutEffect(() => { dragRef.current = drag; placedRef.current = packed.placed; });
  const indexAt = (x: number, y: number) => {
    const hit = placedRef.current.find((p) => { const r = rect(p.col, p.row, p.cols, p.rows); return !p.id.startsWith("draft:") && x >= r.left && x <= r.left + r.width && y >= r.top && y <= r.top + r.height; });
    return hit ? modules.findIndex((m) => m.id === hit.id) : -1;
  };
  // PanResponder callbacks run on gestures, never during render; the refs carry the latest drag state into them.
  // eslint-disable-next-line react-hooks/refs
  const responder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => false,
    onMoveShouldSetPanResponderCapture: () => dragRef.current !== null,
    onPanResponderTerminationRequest: () => false,
    onPanResponderMove: (_, gesture) => {
      const current = dragRef.current;
      if (!current) return;
      const index = indexAt(gesture.moveX - origin.current.x, gesture.moveY - origin.current.y);
      if (index >= 0 && index !== current.target) setDrag({ ...current, target: index });
    },
    onPanResponderRelease: () => {
      const current = dragRef.current;
      if (current) props.onReorder?.(current.id, current.target);
      setDrag(null); props.onDragActive?.(false);
    },
    onPanResponderTerminate: () => { setDrag(null); props.onDragActive?.(false); },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [modules, width, form]);

  const startDrag = (id: string) => {
    if (!editing) return;
    container.current?.measureInWindow((x: number, y: number) => { origin.current = { x, y }; });
    setDrag({ id, target: modules.findIndex((m) => m.id === id) });
    props.onSelect?.(id);
    props.onDragActive?.(true);
  };

  // Resize handle on the selected module: snaps to the visual's allowed sizes.
  const selected = modules.find((m) => m.id === selectedId);
  const resizeHandlers = useMemo(() => {
    if (!selected || !editing) return undefined;
    const placed = packed.placed.find((p) => p.id === selected.id);
    if (!placed) return undefined;
    const start = rect(placed.col, placed.row, placed.cols, placed.rows);
    const snap = (dx: number, dy: number) => snapSize(Math.max(1, Math.round((start.width + dx + grid.gap) / (colWidth + grid.gap))), Math.max(1, Math.round((start.height + dy + grid.gap) / (grid.rowHeight + grid.gap))), allowedSizes(selected), form);
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => props.onDragActive?.(true),
      onPanResponderMove: (_, g) => { const size = snap(g.dx, g.dy); if (size) setResizePreview({ id: selected.id, size }); },
      onPanResponderRelease: (_, g) => { const size = snap(g.dx, g.dy); setResizePreview(null); props.onDragActive?.(false); if (size && size !== selected.size) props.onResize?.(selected.id, size); },
      onPanResponderTerminate: () => { setResizePreview(null); props.onDragActive?.(false); },
    }).panHandlers;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, editing, packed, colWidth, form]);

  const targetId = drag ? modules[drag.target]?.id : null;
  return <View ref={container} {...responder.panHandlers} style={{ height: Math.max(1, packed.rows) * (grid.rowHeight + grid.gap) - grid.gap, width }}>
    {packed.placed.map((placed) => {
      const r = rect(placed.col, placed.row, placed.cols, placed.rows);
      if (placed.id.startsWith("draft:")) {
        const draft = drafts.find((item) => `draft:${item.id}` === placed.id)!;
        const title = draft.module?.recipe?.title ?? draft.module?.sandbox?.title ?? "Layout change";
        return <Pressable key={placed.id} accessibilityRole="button" accessibilityLabel={`Draft from ${draft.source}, not installed: ${title}. Review`} onPress={() => props.onReviewDraft?.(draft)}
          style={{ position: "absolute", ...r, borderWidth: 1.5, borderStyle: "dashed", borderColor: theme.draftBorder, backgroundColor: theme.draftBg, borderRadius: designerTokens.card.radius, paddingVertical: 11, paddingHorizontal: 12, flexDirection: placed.rows > 1 ? "column" : "row", alignItems: placed.rows > 1 ? "flex-start" : "center", justifyContent: placed.rows > 1 ? "center" : "flex-start", gap: 12 }}>
          {placed.rows > 1 ? null : <View style={{ width: 34, height: 34, borderRadius: 8, backgroundColor: theme.draftBadgeBg, alignItems: "center", justifyContent: "center" }}><Sparkle color={theme.draftIcon} /></View>}
          <View style={placed.rows > 1 ? { alignSelf: "stretch" } : { flex: 1, minWidth: 0 }}>
            <T size={10.5} upper color={theme.draftIcon} numberOfLines={1}>{placed.rows > 1 ? `Draft placement · ${sizeDims(draft.module?.size ?? "L", form)}` : `Draft from ${draft.source} · not installed`}</T>
            <T size={13.5} weight={600} numberOfLines={1} style={{ marginTop: 2 }}>{title}</T>
          </View>
          <T size={13} weight={600} color={theme.accent}>{placed.rows > 1 ? "Review draft" : "Review"}</T>
        </Pressable>;
      }
      const module = shown.find((m) => m.id === placed.id)!;
      const isSelected = editing && module.id === selectedId;
      return <View key={module.id} style={{ position: "absolute", ...r }}>
        {isSelected ? <View pointerEvents="none" style={{ position: "absolute", left: -4, top: -4, right: -4, bottom: -4, borderRadius: designerTokens.card.radius + 4, borderWidth: 4, borderColor: designerTokens.card.selectedRing }} /> : null}
        {drag && targetId === module.id && drag.id !== module.id ? <View pointerEvents="none" style={{ position: "absolute", left: -3, top: -3, right: -3, bottom: -3, borderRadius: designerTokens.card.radius + 2, borderWidth: 1.5, borderStyle: "dashed", borderColor: theme.accent }} /> : null}
        <ModuleCard module={module} state={stateOf(module, scope)} selected={isSelected} editing={editing} dragging={drag?.id === module.id}
          onPress={editing ? () => props.onSelect?.(module.id) : undefined}
          onLongPress={editing ? () => startDrag(module.id) : undefined}
          onFix={props.onFix ? () => props.onFix!(module) : undefined}
          onRemove={props.onRemove ? () => props.onRemove!(module) : undefined}
          resizeHandlers={isSelected ? resizeHandlers : undefined} />
      </View>;
    })}
    {(editing || !modules.length) && props.onAdd ? packed.free.map((cell) => {
      const r = rect(cell.col, cell.row, cell.cols, cell.rows);
      return <Pressable key={`free-${cell.row}-${cell.col}`} accessibilityRole="button" onPress={props.onAdd}
        style={{ position: "absolute", ...r, borderWidth: 1.5, borderStyle: "dashed", borderColor: theme.dashed, borderRadius: designerTokens.card.radius, alignItems: "center", justifyContent: "center", flexDirection: "row", gap: 8 }}>
        <PlusIcon color={theme.inkMid} /><T size={13.5} color={theme.inkMid}>{props.freeLabel ? props.freeLabel(cell.cols, cell.rows) : `Free space · ${cell.cols} × ${cell.rows} · add a module`}</T>
      </Pressable>;
    }) : null}
  </View>;
}
