import type { Vector2 } from "@owlbear-rodeo/sdk";

export type MapLayoutMode = "GRID" | "ROW" | "COLUMN" | "STACK";

const positiveOr = (value: number | undefined, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : fallback;

export function snapUpToGrid(value: number, gridSize: number): number {
  const safeGridSize = positiveOr(gridSize, 100);
  return Math.ceil(value / safeGridSize) * safeGridSize;
}

export function snapToNearestGrid(value: number, gridSize: number): number {
  const safeGridSize = positiveOr(gridSize, 100);
  return Math.round(value / safeGridSize) * safeGridSize;
}

export function computeLayoutPositions(
  widths: number[],
  heights: number[],
  layout: MapLayoutMode,
  spacing: number,
  gridSize: number,
  snapToGrid = true,
): Vector2[] {
  const positions: Vector2[] = [];
  const normalizedSpacing = Math.max(0, spacing);
  const safeGridSize = positiveOr(gridSize, 100);

  if (layout === "STACK") {
    for (let i = 0; i < widths.length; i++) {
      positions.push({ x: 0, y: 0 });
    }
    return positions;
  }

  if (layout === "ROW") {
    let x = 0;
    for (let i = 0; i < widths.length; i++) {
      positions.push({ x, y: 0 });
      const nextX = x + widths[i] + normalizedSpacing;
      x = snapToGrid ? snapUpToGrid(nextX, safeGridSize) : nextX;
    }
    return positions;
  }

  if (layout === "COLUMN") {
    let y = 0;
    for (let i = 0; i < widths.length; i++) {
      positions.push({ x: 0, y });
      const nextY = y + heights[i] + normalizedSpacing;
      y = snapToGrid ? snapUpToGrid(nextY, safeGridSize) : nextY;
    }
    return positions;
  }

  const columns = Math.max(1, Math.ceil(Math.sqrt(widths.length)));
  let rowMaxHeight = 0;
  let x = 0;
  let y = 0;

  for (let i = 0; i < widths.length; i++) {
    const column = i % columns;
    if (column === 0) {
      if (i > 0) {
        const nextY = y + rowMaxHeight + normalizedSpacing;
        y = snapToGrid ? snapUpToGrid(nextY, safeGridSize) : nextY;
      }
      x = 0;
      rowMaxHeight = 0;
    }

    positions.push({ x, y });
    const nextX = x + widths[i] + normalizedSpacing;
    x = snapToGrid ? snapUpToGrid(nextX, safeGridSize) : nextX;
    rowMaxHeight = Math.max(rowMaxHeight, heights[i]);
  }

  return positions;
}

export interface GroupedLayoutEntry {
  /** Entries sharing a key (e.g. one Foundry scene) move together as one block. */
  groupKey?: string;
  width: number;
  height: number;
  /** Position inside the source scene, already in target pixels. */
  placement?: Vector2;
}

/**
 * Lays out maps so each source scene keeps its own internal arrangement and
 * different scenes never overlap: every group becomes one block, the blocks
 * are arranged with the chosen layout, and members keep their offsets.
 */
export function layoutMapGroups(
  entries: GroupedLayoutEntry[],
  layout: MapLayoutMode,
  spacing: number,
  gridSize: number,
  snapToGrid = true,
): Vector2[] {
  const safeGridSize = positiveOr(gridSize, 100);
  const blocks: { members: number[]; origin: Vector2; width: number; height: number }[] = [];
  const blockByGroupKey = new Map<string, number>();

  entries.forEach((entry, index) => {
    const groupKey = entry.placement ? entry.groupKey : undefined;
    const existingBlock =
      groupKey !== undefined ? blockByGroupKey.get(groupKey) : undefined;
    if (existingBlock !== undefined) {
      blocks[existingBlock].members.push(index);
      return;
    }
    if (groupKey !== undefined) blockByGroupKey.set(groupKey, blocks.length);
    blocks.push({ members: [index], origin: { x: 0, y: 0 }, width: 0, height: 0 });
  });

  for (const block of blocks) {
    const reference = entries[block.members[0]];
    if (!reference.placement) {
      block.width = reference.width;
      block.height = reference.height;
      continue;
    }

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const index of block.members) {
      const { placement, width, height } = entries[index];
      if (!placement) continue;
      minX = Math.min(minX, placement.x);
      minY = Math.min(minY, placement.y);
      maxX = Math.max(maxX, placement.x + width);
      maxY = Math.max(maxY, placement.y + height);
    }

    // Keep the first map (the scene background when there is one) on the
    // grid lattice so its painted grid lines stay aligned after the move.
    const origin = snapToGrid
      ? {
          x:
            reference.placement.x -
            snapUpToGrid(reference.placement.x - minX, safeGridSize),
          y:
            reference.placement.y -
            snapUpToGrid(reference.placement.y - minY, safeGridSize),
        }
      : { x: minX, y: minY };
    block.origin = origin;
    block.width = maxX - origin.x;
    block.height = maxY - origin.y;
  }

  const blockPositions = computeLayoutPositions(
    blocks.map((block) => block.width),
    blocks.map((block) => block.height),
    layout,
    spacing,
    safeGridSize,
    snapToGrid,
  );

  const positions: Vector2[] = Array.from({ length: entries.length });
  blocks.forEach((block, blockIndex) => {
    const blockPosition = blockPositions[blockIndex];
    for (const index of block.members) {
      const placement = entries[index].placement;
      positions[index] = placement
        ? {
            x: blockPosition.x + placement.x - block.origin.x,
            y: blockPosition.y + placement.y - block.origin.y,
          }
        : { x: blockPosition.x, y: blockPosition.y };
    }
  });
  return positions;
}

/**
 * Splits entries into groups that share a key, in first-seen order.
 * Entries without a key each form their own group.
 */
export function groupIndexesByKey(keys: (string | undefined)[]): number[][] {
  const groups: number[][] = [];
  const groupByKey = new Map<string, number[]>();
  keys.forEach((key, index) => {
    if (key === undefined) {
      groups.push([index]);
      return;
    }
    const existing = groupByKey.get(key);
    if (existing) {
      existing.push(index);
      return;
    }
    const group = [index];
    groupByKey.set(key, group);
    groups.push(group);
  });
  return groups;
}
