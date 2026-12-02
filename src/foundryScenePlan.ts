import type {
  FoundryVTTData,
  FoundryVTTDrawing,
  FoundryVTTLight,
  FoundryVTTTile,
  FoundryVTTWall,
  VTTMapData,
} from "./vttTypes";
import {
  getFoundryDocumentLevelIds,
  getFoundryInitialLevel,
  getFoundryLegacyBackgroundPaths,
  getFoundryLevelBackgroundPath,
  getFoundryLevelBackgroundShift,
  getFoundrySceneLevels,
  splitFoundrySceneByLevel,
} from "./foundryLevels.ts";
import { classifyFoundryTileOverlay } from "./foundryOverhead.ts";
import { getImagePlacementScale } from "./mapLayout.ts";

export type FoundryPoint = { x: number; y: number };

export type FoundryMapFootprint = {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  mirrorX?: boolean;
  mirrorY?: boolean;
  polygon: FoundryPoint[];
};

export type FoundryVisualLayer = {
  id: string;
  sourceIndex: number;
  kind: "background" | "tile";
  path: string;
  footprint: FoundryMapFootprint;
  elevation: number;
  z: number;
  sort: number;
  orderIndex: number;
  /** Foundry v14 levels the layer is shown on; empty means every level. */
  levelIds: string[];
};

export type FoundryLogicalMap = {
  id: string;
  label: string;
  footprint: FoundryMapFootprint;
  layers: FoundryVisualLayer[];
  primaryLayer: FoundryVisualLayer;
  wallIndexes: number[];
  lightIndexes: number[];
  drawingIndexes: number[];
  ambiguousWallIndexes: number[];
  ambiguousLightIndexes: number[];
  ambiguousDrawingIndexes: number[];
  matchTerms: string[];
  levelIds: string[];
};

export type FoundryScenePlan = {
  sceneId: string;
  maps: FoundryLogicalMap[];
  ignoredLayers: FoundryVisualLayer[];
  ambiguousWallIndexes: number[];
  ambiguousLightIndexes: number[];
  ambiguousDrawingIndexes: number[];
  unassignedWallIndexes: number[];
  unassignedLightIndexes: number[];
  unassignedDrawingIndexes: number[];
};

type LogicalMapDraft = Omit<
  FoundryLogicalMap,
  | "label"
  | "wallIndexes"
  | "lightIndexes"
  | "drawingIndexes"
  | "ambiguousWallIndexes"
  | "ambiguousLightIndexes"
  | "ambiguousDrawingIndexes"
  | "matchTerms"
  | "levelIds"
> & {
  levelIds: string[];
  featureSupport: number;
};

const EPSILON = 0.0001;
const COMPOSITION_OVERLAP_RATIO = 0.9;
const SMALL_LAYER_AREA_RATIO = 0.12;

const finiteNumber = (value: unknown, fallback = 0): number =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

const uuidDocumentId = (uuid: unknown): string => {
  if (typeof uuid !== "string") return "";
  const match = uuid.trim().match(/(?:^|\.)Scene\.([^.]+)$/);
  return match?.[1] ?? "";
};

// Foundry's "Export Data" drops the scene _id, but keeps where the scene came
// from in _stats. Recover the original id so maps imported from a module ZIP
// keep matching a scene JSON exported from a world.
export const resolveFoundrySceneId = (scene: FoundryVTTData): string =>
  scene._id?.trim() ||
  uuidDocumentId(scene._stats?.compendiumSource) ||
  uuidDocumentId(scene._stats?.exportSource?.uuid) ||
  uuidDocumentId(scene._stats?.duplicateSource) ||
  scene.name?.trim() ||
  "scene";

// Foundry v9 stored the background offset as shiftX/shiftY; v10 moved it to
// background.offsetX/offsetY. A zero legacy shift means "unset", not "no offset".
export const getFoundryBackgroundShift = (scene: FoundryVTTData): FoundryPoint => ({
  x: finiteNumber(scene.shiftX) || finiteNumber(scene.background?.offsetX),
  y: finiteNumber(scene.shiftY) || finiteNumber(scene.background?.offsetY),
});

const getGridSize = (scene: FoundryVTTData): number => {
  const value = typeof scene.grid === "object" ? scene.grid.size : Number(scene.grid);
  return Number.isFinite(value) && value > 0 ? value : 100;
};

// Foundry GRID_TYPES: 0 gridless, 1 square, 2/3 hex rows (pointy-top), 4/5 hex
// columns (flat-top). Foundry's hex size and Owlbear's hex dpi both measure
// across the flat sides. Owlbear has no gridless scenes, so those stay square.
export function getFoundryOwlbearGridType(
  scene: FoundryVTTData,
): NonNullable<VTTMapData["gridType"]> {
  const type = typeof scene.grid === "object" ? Number(scene.grid.type) : Number(scene.gridType);
  if (type === 2 || type === 3) return "HEX_VERTICAL";
  if (type === 4 || type === 5) return "HEX_HORIZONTAL";
  return "SQUARE";
}

const rotatePoint = (point: FoundryPoint, center: FoundryPoint, degrees: number): FoundryPoint => {
  if (!Number.isFinite(degrees) || degrees % 360 === 0) return point;
  const radians = (degrees * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const dx = point.x - center.x;
  const dy = point.y - center.y;
  return {
    x: center.x + dx * cos - dy * sin,
    y: center.y + dx * sin + dy * cos,
  };
};

const buildFootprint = (
  x: number,
  y: number,
  width: number,
  height: number,
  rotation: number,
  scaleX = 1,
  scaleY = 1,
): FoundryMapFootprint => {
  const scaledWidth = width * Math.abs(scaleX);
  const scaledHeight = height * Math.abs(scaleY);
  const center = { x: x + scaledWidth / 2, y: y + scaledHeight / 2 };
  const polygon = [
    { x, y },
    { x: x + scaledWidth, y },
    { x: x + scaledWidth, y: y + scaledHeight },
    { x, y: y + scaledHeight },
  ].map((point) => rotatePoint(point, center, rotation));
  return {
    x,
    y,
    width: scaledWidth,
    height: scaledHeight,
    rotation,
    polygon,
    mirrorX: scaleX < 0,
    mirrorY: scaleY < 0,
  };
};

const signedPolygonArea = (polygon: FoundryPoint[]): number => {
  let area = 0;
  for (let index = 0; index < polygon.length; index++) {
    const current = polygon[index];
    const next = polygon[(index + 1) % polygon.length];
    area += current.x * next.y - next.x * current.y;
  }
  return area / 2;
};

const polygonArea = (polygon: FoundryPoint[]): number => Math.abs(signedPolygonArea(polygon));

const cross = (a: FoundryPoint, b: FoundryPoint, c: FoundryPoint): number =>
  (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);

const lineIntersection = (
  start: FoundryPoint,
  end: FoundryPoint,
  clipStart: FoundryPoint,
  clipEnd: FoundryPoint,
): FoundryPoint => {
  const x1 = start.x;
  const y1 = start.y;
  const x2 = end.x;
  const y2 = end.y;
  const x3 = clipStart.x;
  const y3 = clipStart.y;
  const x4 = clipEnd.x;
  const y4 = clipEnd.y;
  const denominator = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4);
  if (Math.abs(denominator) <= EPSILON) return end;
  return {
    x: ((x1 * y2 - y1 * x2) * (x3 - x4) - (x1 - x2) * (x3 * y4 - y3 * x4)) / denominator,
    y: ((x1 * y2 - y1 * x2) * (y3 - y4) - (y1 - y2) * (x3 * y4 - y3 * x4)) / denominator,
  };
};

const intersectConvexPolygons = (subject: FoundryPoint[], clip: FoundryPoint[]): FoundryPoint[] => {
  let output = [...subject];
  const orientation = signedPolygonArea(clip) >= 0 ? 1 : -1;
  for (let index = 0; index < clip.length; index++) {
    const clipStart = clip[index];
    const clipEnd = clip[(index + 1) % clip.length];
    const input = output;
    output = [];
    if (input.length === 0) break;
    let previous = input[input.length - 1];
    for (const current of input) {
      const currentInside = orientation * cross(clipStart, clipEnd, current) >= -EPSILON;
      const previousInside = orientation * cross(clipStart, clipEnd, previous) >= -EPSILON;
      if (currentInside) {
        if (!previousInside) {
          output.push(lineIntersection(previous, current, clipStart, clipEnd));
        }
        output.push(current);
      } else if (previousInside) {
        output.push(lineIntersection(previous, current, clipStart, clipEnd));
      }
      previous = current;
    }
  }
  return output;
};

const intersectionArea = (left: FoundryMapFootprint, right: FoundryMapFootprint): number =>
  polygonArea(intersectConvexPolygons(left.polygon, right.polygon));

const pointOnSegment = (point: FoundryPoint, start: FoundryPoint, end: FoundryPoint): boolean => {
  if (Math.abs(cross(start, end, point)) > EPSILON) return false;
  return (
    point.x >= Math.min(start.x, end.x) - EPSILON &&
    point.x <= Math.max(start.x, end.x) + EPSILON &&
    point.y >= Math.min(start.y, end.y) - EPSILON &&
    point.y <= Math.max(start.y, end.y) + EPSILON
  );
};

const pointInPolygon = (point: FoundryPoint, polygon: FoundryPoint[]): boolean => {
  let inside = false;
  for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index++) {
    const currentPoint = polygon[index];
    const previousPoint = polygon[previous];
    if (pointOnSegment(point, previousPoint, currentPoint)) return true;
    const crosses =
      currentPoint.y > point.y !== previousPoint.y > point.y &&
      point.x <
        ((previousPoint.x - currentPoint.x) * (point.y - currentPoint.y)) /
          (previousPoint.y - currentPoint.y) +
          currentPoint.x;
    if (crosses) inside = !inside;
  }
  return inside;
};

const basename = (path: string): string => {
  const segments = path.trim().split("/");
  return (segments[segments.length - 1] || path)
    .replace(/\.[^/.]+$/, "")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
};

export type FoundryMapPlacementHint = {
  x?: number;
  y?: number;
  targetWidth?: number;
  targetHeight?: number;
  rotation?: number;
  scaleX?: number;
  scaleY?: number;
};

// Where one map image sits in scene pixels. Without a placement the image is
// the scene background, which fills the scene rectangle inside the padding.
export const resolveFoundryMapFootprint = (
  scene: FoundryVTTData,
  placement?: FoundryMapPlacementHint,
): FoundryMapFootprint => {
  if (
    typeof placement?.x === "number" &&
    Number.isFinite(placement.x) &&
    typeof placement.y === "number" &&
    Number.isFinite(placement.y)
  ) {
    const width = finiteNumber(placement.targetWidth);
    const height = finiteNumber(placement.targetHeight);
    return buildFootprint(
      placement.x,
      placement.y,
      width > 0 ? width : scene.width,
      height > 0 ? height : scene.height,
      finiteNumber(placement.rotation),
      getImagePlacementScale(placement.scaleX, width),
      getImagePlacementScale(placement.scaleY, height),
    );
  }
  const gridSize = getGridSize(scene);
  const padX = Math.ceil((scene.width * finiteNumber(scene.padding)) / gridSize) * gridSize;
  const padY = Math.ceil((scene.height * finiteNumber(scene.padding)) / gridSize) * gridSize;
  const shift = getFoundryBackgroundShift(scene);
  return buildFootprint(
    padX + shift.x,
    padY + shift.y,
    scene.width,
    scene.height,
    finiteNumber(scene.background?.rotation),
    finiteNumber(scene.background?.scaleX, 1),
    finiteNumber(scene.background?.scaleY, 1),
  );
};

const getTilePath = (tile: FoundryVTTTile): string => (tile.texture?.src || tile.img || "").trim();

const buildVisualLayers = (scene: FoundryVTTData): FoundryVisualLayer[] => {
  const layers: FoundryVisualLayer[] = [];
  const gridSize = getGridSize(scene);
  const padX = Math.ceil((scene.width * finiteNumber(scene.padding)) / gridSize) * gridSize;
  const padY = Math.ceil((scene.height * finiteNumber(scene.padding)) / gridSize) * gridSize;
  const [backgroundPath] = getFoundryLegacyBackgroundPaths(scene);
  const initialLevel = getFoundryInitialLevel(scene);
  if (backgroundPath && scene.width > 0 && scene.height > 0) {
    const shift = getFoundryBackgroundShift(scene);
    const rotation = finiteNumber(scene.background?.rotation);
    layers.push({
      id: `background:${backgroundPath}`,
      sourceIndex: -1,
      kind: "background",
      path: backgroundPath,
      footprint: buildFootprint(
        padX + shift.x,
        padY + shift.y,
        scene.width,
        scene.height,
        rotation,
        finiteNumber(scene.background?.scaleX, 1),
        finiteNumber(scene.background?.scaleY, 1),
      ),
      elevation: finiteNumber(initialLevel?.elevation?.bottom),
      z: 0,
      sort: 0,
      orderIndex: -1,
      levelIds: initialLevel ? [initialLevel._id] : [],
    });
  }

  for (const level of getFoundrySceneLevels(scene)) {
    const path = getFoundryLevelBackgroundPath(level);
    if (!path || scene.width <= 0 || scene.height <= 0) continue;
    const shift = getFoundryLevelBackgroundShift(scene, level);
    layers.push({
      id: `level:${level._id}`,
      sourceIndex: -1,
      kind: "background",
      path,
      footprint: buildFootprint(
        padX + shift.x,
        padY + shift.y,
        scene.width,
        scene.height,
        finiteNumber(level.textures?.rotation),
        finiteNumber(level.textures?.scaleX, 1),
        finiteNumber(level.textures?.scaleY, 1),
      ),
      elevation: finiteNumber(level.elevation?.bottom),
      z: 0,
      sort: finiteNumber(level.sort),
      orderIndex: -1,
      levelIds: [level._id],
    });
  }

  const tiles = Array.isArray(scene.tiles) ? scene.tiles : [];
  tiles.forEach((tile, index) => {
    if (!tile || typeof tile !== "object" || tile.hidden === true) return;
    const path = getTilePath(tile);
    const width = finiteNumber(tile.width);
    const height = finiteNumber(tile.height);
    const alpha = finiteNumber(tile.alpha, 1);
    if (!path || width <= 0 || height <= 0 || alpha <= 0.001) return;
    // Roofs and canopies cover maps without being one; a scene-wide canopy
    // would otherwise merge maps that sit side by side.
    if (classifyFoundryTileOverlay(scene, tile)) return;
    const x = finiteNumber(tile.x);
    const y = finiteNumber(tile.y);
    const rotation = finiteNumber(tile.rotation);
    layers.push({
      id: tile._id?.trim() || `tile:${index}:${path}`,
      sourceIndex: index,
      kind: "tile",
      path,
      footprint: buildFootprint(
        x,
        y,
        width,
        height,
        rotation,
        getImagePlacementScale(tile.texture?.scaleX, width),
        getImagePlacementScale(tile.texture?.scaleY, height),
      ),
      elevation: finiteNumber(tile.elevation),
      z: finiteNumber(tile.z),
      sort: finiteNumber(tile.sort),
      orderIndex: index,
      levelIds: getFoundryDocumentLevelIds(tile),
    });
  });
  return layers;
};

const sharesLevel = (left: string[], right: string[]): boolean =>
  left.length === 0 || right.length === 0 || left.some((id) => right.includes(id));

const shouldCompose = (left: FoundryVisualLayer, right: FoundryVisualLayer): boolean => {
  // Floors of a v14 scene sit on top of each other but are separate maps.
  if (!sharesLevel(left.levelIds, right.levelIds)) return false;
  const leftArea = polygonArea(left.footprint.polygon);
  const rightArea = polygonArea(right.footprint.polygon);
  const smallerArea = Math.min(leftArea, rightArea);
  if (smallerArea <= EPSILON) return false;
  const overlap = intersectionArea(left.footprint, right.footprint);
  return overlap / smallerArea >= COMPOSITION_OVERLAP_RATIO;
};

const buildLayerGroups = (layers: FoundryVisualLayer[]): FoundryVisualLayer[][] => {
  const parent = layers.map((_, index) => index);
  const find = (value: number): number => {
    let current = value;
    while (parent[current] !== current) {
      parent[current] = parent[parent[current]];
      current = parent[current];
    }
    return current;
  };
  const groupLevels = layers.map(({ levelIds }) => levelIds);
  const union = (left: number, right: number) => {
    const leftRoot = find(left);
    const rightRoot = find(right);
    if (leftRoot === rightRoot) return;
    const leftLevels = groupLevels[leftRoot];
    const rightLevels = groupLevels[rightRoot];
    if (!sharesLevel(leftLevels, rightLevels)) return;
    parent[rightRoot] = leftRoot;
    // Keep the common floor constraint when a shared layer joins a group.
    groupLevels[leftRoot] =
      leftLevels.length && rightLevels.length
        ? leftLevels.filter((id) => rightLevels.includes(id))
        : [...leftLevels, ...rightLevels];
  };
  for (let left = 0; left < layers.length; left++) {
    for (let right = left + 1; right < layers.length; right++) {
      if (shouldCompose(layers[left], layers[right])) union(left, right);
    }
  }
  const groups = new Map<number, FoundryVisualLayer[]>();
  layers.forEach((layer, index) => {
    const root = find(index);
    const group = groups.get(root) ?? [];
    group.push(layer);
    groups.set(root, group);
  });
  return Array.from(groups.values());
};

const layerOrder = (layer: FoundryVisualLayer): number =>
  layer.elevation * 1_000_000 + layer.z * 1_000 + layer.sort * 10 + layer.orderIndex;

const choosePrimaryLayer = (layers: FoundryVisualLayer[]): FoundryVisualLayer =>
  [...layers].sort((left, right) => {
    const areaDifference =
      polygonArea(right.footprint.polygon) - polygonArea(left.footprint.polygon);
    if (Math.abs(areaDifference) > EPSILON) return areaDifference;
    return layerOrder(right) - layerOrder(left);
  })[0];

const wallMidpoint = (wall: FoundryVTTWall): FoundryPoint | null => {
  if (!Array.isArray(wall.c) || wall.c.length < 4) return null;
  const [x1, y1, x2, y2] = wall.c.map(Number);
  if (![x1, y1, x2, y2].every(Number.isFinite)) return null;
  return { x: (x1 + x2) / 2, y: (y1 + y2) / 2 };
};

const lightPoint = (light: FoundryVTTLight): FoundryPoint | null =>
  Number.isFinite(light.x) && Number.isFinite(light.y) ? { x: light.x, y: light.y } : null;

const drawingPoint = (drawing: FoundryVTTDrawing): FoundryPoint | null => {
  const x = finiteNumber(drawing.x, Number.NaN);
  const y = finiteNumber(drawing.y, Number.NaN);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const width = finiteNumber(drawing.shape?.width ?? drawing.width);
  const height = finiteNumber(drawing.shape?.height ?? drawing.height);
  return { x: x + width / 2, y: y + height / 2 };
};

const countFeatureSupport = (
  scene: FoundryVTTData,
  footprint: FoundryMapFootprint,
  competingFootprints: FoundryMapFootprint[],
): number => {
  const walls = Array.isArray(scene.walls) ? scene.walls : [];
  const lights = Array.isArray(scene.lights) ? scene.lights : [];
  const drawings = Array.isArray(scene.drawings) ? scene.drawings : [];
  const wallCount = walls.filter((wall) => {
    if (!wall || typeof wall !== "object") return false;
    const point = wallMidpoint(wall);
    return (
      !!point &&
      pointInPolygon(point, footprint.polygon) &&
      !competingFootprints.some((candidate) => pointInPolygon(point, candidate.polygon))
    );
  }).length;
  const lightCount = lights.filter((light) => {
    if (!light || typeof light !== "object") return false;
    const point = lightPoint(light);
    return (
      !!point &&
      pointInPolygon(point, footprint.polygon) &&
      !competingFootprints.some((candidate) => pointInPolygon(point, candidate.polygon))
    );
  }).length;
  const drawingCount = drawings.filter((drawing) => {
    if (!drawing || typeof drawing !== "object" || drawing.interface === true) {
      return false;
    }
    const point = drawingPoint(drawing);
    return (
      !!point &&
      pointInPolygon(point, footprint.polygon) &&
      !competingFootprints.some((candidate) => pointInPolygon(point, candidate.polygon))
    );
  }).length;
  return wallCount + lightCount * 2 + drawingCount * 2;
};

const buildDraftMaps = (
  scene: FoundryVTTData,
  groups: FoundryVisualLayer[][],
  levelId?: string,
): LogicalMapDraft[] => {
  const drafts = groups.map((layers) => {
    const primaryLayer = choosePrimaryLayer(layers);
    const sortedLayerIds = layers
      .map((layer) => layer.id)
      .sort()
      .join("|");
    const sceneId = resolveFoundrySceneId(scene);
    // The same set of shared layers can be the entire artwork on several floors.
    const levelSuffix =
      levelId && layers.every(({ levelIds }) => levelIds.length !== 1) ? `::level:${levelId}` : "";
    return {
      id: `${sceneId}::logical-map::${sortedLayerIds}${levelSuffix}`,
      levelIds: levelId
        ? [levelId]
        : Array.from(new Set(layers.flatMap((layer) => layer.levelIds))),
      footprint: primaryLayer.footprint,
      layers: [...layers].sort((left, right) => layerOrder(left) - layerOrder(right)),
      primaryLayer,
      featureSupport: 0,
    };
  });
  return drafts.map((draft, index) => ({
    ...draft,
    featureSupport: countFeatureSupport(
      scene,
      draft.footprint,
      drafts
        .filter((_, candidateIndex) => candidateIndex !== index)
        .map((candidate) => candidate.footprint),
    ),
  }));
};

const filterMapDrafts = (
  drafts: LogicalMapDraft[],
): { maps: LogicalMapDraft[]; ignored: LogicalMapDraft[] } => {
  if (drafts.length <= 1) return { maps: drafts, ignored: [] };
  const maxArea = Math.max(...drafts.map((draft) => polygonArea(draft.footprint.polygon)));
  const maps = drafts.filter((draft) => {
    const area = polygonArea(draft.footprint.polygon);
    return area >= maxArea * SMALL_LAYER_AREA_RATIO || draft.featureSupport > 0;
  });
  if (maps.length === 0) return { maps: drafts, ignored: [] };
  const mapIds = new Set(maps.map((draft) => draft.id));
  return {
    maps,
    ignored: drafts.filter((draft) => !mapIds.has(draft.id)),
  };
};

const assignPointToMap = (
  point: FoundryPoint,
  maps: LogicalMapDraft[],
  levelIds: string[] = [],
): { mapIndex?: number; ambiguousMapIndexes: number[]; levelMapIndexes?: number[] } => {
  const candidates = maps
    .map((map, index) => ({ map, index }))
    .filter(
      ({ map }) =>
        sharesLevel(levelIds, map.levelIds) && pointInPolygon(point, map.footprint.polygon),
    );
  if (candidates.length === 0) return { ambiguousMapIndexes: [] };
  if (candidates.length === 1) {
    return { mapIndex: candidates[0].index, ambiguousMapIndexes: [] };
  }

  const hasPositiveOverlap = candidates.some((candidate, index) =>
    candidates
      .slice(index + 1)
      .some((other) => intersectionArea(candidate.map.footprint, other.map.footprint) > EPSILON),
  );
  if (hasPositiveOverlap) {
    // An untagged feature over stacked floors belongs to every floor.
    const spansSeparateLevels = candidates.every(
      (candidate, index) =>
        candidate.map.levelIds.length > 0 &&
        candidates
          .slice(index + 1)
          .every((other) => !sharesLevel(candidate.map.levelIds, other.map.levelIds)),
    );
    if (spansSeparateLevels) {
      return {
        ambiguousMapIndexes: [],
        levelMapIndexes: candidates.map((candidate) => candidate.index),
      };
    }
    return {
      ambiguousMapIndexes: candidates.map((candidate) => candidate.index),
    };
  }

  // Adjacent map footprints may both include a feature exactly on their shared edge.
  // Prefer the right-most/lower footprint, matching half-open rectangle ownership.
  const selected = [...candidates].sort((left, right) => {
    const xDifference = right.map.footprint.x - left.map.footprint.x;
    if (Math.abs(xDifference) > EPSILON) return xDifference;
    return right.map.footprint.y - left.map.footprint.y;
  })[0];
  return { mapIndex: selected.index, ambiguousMapIndexes: [] };
};

// Map titles usually sit just above a map's top edge, outside every footprint.
const findTitledMapIndex = (
  point: FoundryPoint,
  maps: LogicalMapDraft[],
  gridSize: number,
  levelIds: string[],
): number | undefined => {
  const matches = maps
    .map((map, index) => {
      const footprint = map.footprint;
      const centerX = footprint.x + footprint.width / 2;
      const horizontalDistance = Math.abs(point.x - centerX) / footprint.width;
      const verticalDistance = Math.abs(point.y - footprint.y);
      const isNear =
        sharesLevel(levelIds, map.levelIds) &&
        horizontalDistance <= 0.55 &&
        verticalDistance <= Math.max(gridSize * 4, footprint.height * 0.2);
      return { index, score: horizontalDistance + verticalDistance / footprint.height, isNear };
    })
    .filter((match) => match.isNear)
    .sort((left, right) => left.score - right.score);
  return matches[0]?.index;
};

const getInterfaceLabels = (scene: FoundryVTTData, maps: LogicalMapDraft[]): string[][] => {
  const labels = maps.map(() => [] as string[]);
  const drawings = Array.isArray(scene.drawings) ? scene.drawings : [];
  const gridSize = getGridSize(scene);
  for (const drawing of drawings) {
    if (!drawing || typeof drawing !== "object" || drawing.interface !== true) {
      continue;
    }
    const text = typeof drawing.text === "string" ? drawing.text.trim() : "";
    const point = drawingPoint(drawing);
    if (!text || !point) continue;
    const mapIndex = findTitledMapIndex(point, maps, gridSize, getFoundryDocumentLevelIds(drawing));
    if (mapIndex === undefined) continue;
    const target = labels[mapIndex];
    if (!target.includes(text)) target.push(text);
  }
  return labels;
};

const buildMapLabels = (scene: FoundryVTTData, maps: LogicalMapDraft[]): string[] => {
  const interfaceLabels = getInterfaceLabels(scene, maps);
  const levelNames = new Map(
    getFoundrySceneLevels(scene).map((level) => [level._id, level.name?.trim() ?? ""]),
  );
  const primaryNames = maps.map((map) => {
    const levelName = map.levelIds.length === 1 ? levelNames.get(map.levelIds[0]) : undefined;
    return levelName || basename(map.primaryLayer.path);
  });
  return maps.map((_, index) => {
    const labels = interfaceLabels[index];
    if (labels.length > 0) {
      return [...labels]
        .sort((left, right) => {
          const leftLevel = /level|floor/i.test(left) ? 0 : 1;
          const rightLevel = /level|floor/i.test(right) ? 0 : 1;
          return leftLevel - rightLevel;
        })
        .join(" · ");
    }
    const primaryName = primaryNames[index] || scene.name || `Map ${index + 1}`;
    const duplicateCount = primaryNames.filter((name) => name === primaryName).length;
    return duplicateCount > 1 ? `${primaryName} · Map ${index + 1}` : primaryName;
  });
};

export function buildFoundryScenePlan(scene: FoundryVTTData): FoundryScenePlan {
  const sceneId = resolveFoundrySceneId(scene);
  const layers = buildVisualLayers(scene);
  if (layers.length === 0) {
    return {
      sceneId,
      maps: [],
      ignoredLayers: [],
      ambiguousWallIndexes: [],
      ambiguousLightIndexes: [],
      ambiguousDrawingIndexes: [],
      unassignedWallIndexes: [],
      unassignedLightIndexes: [],
      unassignedDrawingIndexes: [],
    };
  }

  // Compose each mapped floor independently. Shared tiles are available on
  // every matching floor without connecting their logical maps.
  const floorDrafts = splitFoundrySceneByLevel(scene).map(({ level, scene: floor }) => {
    const floorLayers = level
      ? layers.filter(({ levelIds }) => sharesLevel([level._id], levelIds))
      : layers;
    return filterMapDrafts(buildDraftMaps(floor, buildLayerGroups(floorLayers), level?._id));
  });
  const maps = floorDrafts
    .flatMap(({ maps }) => maps)
    .sort((left, right) => {
      const yDifference = left.footprint.y - right.footprint.y;
      if (Math.abs(yDifference) > Math.min(left.footprint.height, right.footprint.height) * 0.25) {
        return yDifference;
      }
      return left.footprint.x - right.footprint.x;
    });
  const labels = buildMapLabels(scene, maps);
  const wallAssignments = maps.map(() => [] as number[]);
  const lightAssignments = maps.map(() => [] as number[]);
  const drawingAssignments = maps.map(() => [] as number[]);
  const ambiguousWallAssignments = maps.map(() => [] as number[]);
  const ambiguousLightAssignments = maps.map(() => [] as number[]);
  const ambiguousDrawingAssignments = maps.map(() => [] as number[]);
  const ambiguousWallIndexes: number[] = [];
  const ambiguousLightIndexes: number[] = [];
  const ambiguousDrawingIndexes: number[] = [];
  const unassignedWallIndexes: number[] = [];
  const unassignedLightIndexes: number[] = [];
  const unassignedDrawingIndexes: number[] = [];

  const walls = Array.isArray(scene.walls) ? scene.walls : [];
  walls.forEach((wall, index) => {
    if (!wall || typeof wall !== "object") return;
    const point = wallMidpoint(wall);
    if (!point) return;
    const assignment = assignPointToMap(point, maps, getFoundryDocumentLevelIds(wall));
    if (assignment.ambiguousMapIndexes.length > 0) {
      ambiguousWallIndexes.push(index);
      assignment.ambiguousMapIndexes.forEach((mapIndex) =>
        ambiguousWallAssignments[mapIndex].push(index),
      );
    } else if (assignment.levelMapIndexes) {
      assignment.levelMapIndexes.forEach((mapIndex) => wallAssignments[mapIndex].push(index));
    } else if (assignment.mapIndex === undefined) unassignedWallIndexes.push(index);
    else wallAssignments[assignment.mapIndex].push(index);
  });

  const lights = Array.isArray(scene.lights) ? scene.lights : [];
  lights.forEach((light, index) => {
    if (!light || typeof light !== "object") return;
    const point = lightPoint(light);
    if (!point) return;
    const assignment = assignPointToMap(point, maps, getFoundryDocumentLevelIds(light));
    if (assignment.ambiguousMapIndexes.length > 0) {
      ambiguousLightIndexes.push(index);
      assignment.ambiguousMapIndexes.forEach((mapIndex) =>
        ambiguousLightAssignments[mapIndex].push(index),
      );
    } else if (assignment.levelMapIndexes) {
      assignment.levelMapIndexes.forEach((mapIndex) => lightAssignments[mapIndex].push(index));
    } else if (assignment.mapIndex === undefined) unassignedLightIndexes.push(index);
    else lightAssignments[assignment.mapIndex].push(index);
  });

  const drawings = Array.isArray(scene.drawings) ? scene.drawings : [];
  const gridSize = getGridSize(scene);
  drawings.forEach((drawing, index) => {
    if (!drawing || typeof drawing !== "object") return;
    const point = drawingPoint(drawing);
    if (!point) return;
    const assignment = assignPointToMap(point, maps, getFoundryDocumentLevelIds(drawing));
    if (assignment.mapIndex === undefined && assignment.ambiguousMapIndexes.length === 0) {
      assignment.mapIndex = findTitledMapIndex(
        point,
        maps,
        gridSize,
        getFoundryDocumentLevelIds(drawing),
      );
    }
    if (assignment.ambiguousMapIndexes.length > 0) {
      ambiguousDrawingIndexes.push(index);
      assignment.ambiguousMapIndexes.forEach((mapIndex) =>
        ambiguousDrawingAssignments[mapIndex].push(index),
      );
    } else if (assignment.levelMapIndexes) {
      assignment.levelMapIndexes.forEach((mapIndex) => drawingAssignments[mapIndex].push(index));
    } else if (assignment.mapIndex === undefined) unassignedDrawingIndexes.push(index);
    else drawingAssignments[assignment.mapIndex].push(index);
  });

  const logicalMaps: FoundryLogicalMap[] = maps.map((map, index) => {
    const matchTerms = Array.from(
      new Set(
        [
          labels[index],
          ...map.layers.flatMap((layer) => [layer.path, basename(layer.path)]),
        ].filter((value): value is string => !!value),
      ),
    );
    return {
      id: map.id,
      label: labels[index],
      footprint: map.footprint,
      layers: map.layers,
      primaryLayer: map.primaryLayer,
      wallIndexes: wallAssignments[index],
      lightIndexes: lightAssignments[index],
      drawingIndexes: drawingAssignments[index],
      ambiguousWallIndexes: ambiguousWallAssignments[index],
      ambiguousLightIndexes: ambiguousLightAssignments[index],
      ambiguousDrawingIndexes: ambiguousDrawingAssignments[index],
      matchTerms,
      levelIds: map.levelIds,
    };
  });

  return {
    sceneId,
    maps: logicalMaps,
    ignoredLayers: floorDrafts.flatMap(({ ignored }) => ignored.flatMap(({ layers }) => layers)),
    ambiguousWallIndexes,
    ambiguousLightIndexes,
    ambiguousDrawingIndexes,
    unassignedWallIndexes,
    unassignedLightIndexes,
    unassignedDrawingIndexes,
  };
}

export function findFoundryMapLayer(
  maps: FoundryLogicalMap[],
  layerId: string,
  levelId?: string,
  logicalMapId?: string,
): { map: FoundryLogicalMap; layer: FoundryVisualLayer } | undefined {
  const matches = maps.flatMap((map) => {
    if (levelId && !map.levelIds.includes(levelId)) return [];
    const layer = map.layers.find(({ id }) => id === layerId);
    return layer ? [{ map, layer }] : [];
  });
  return (
    matches.find(({ map }) => map.id === logicalMapId) ??
    (matches.length === 1 ? matches[0] : undefined)
  );
}

export function selectFoundryLogicalMapFeatures(
  scene: FoundryVTTData,
  map: FoundryLogicalMap,
  scope: "selected-map" | "full-scene",
): FoundryVTTData {
  if (scope === "full-scene") return scene;
  const walls = Array.isArray(scene.walls) ? scene.walls : [];
  const lights = Array.isArray(scene.lights) ? scene.lights : [];
  const drawings = Array.isArray(scene.drawings) ? scene.drawings : [];
  return {
    ...scene,
    walls: map.wallIndexes
      .map((index) => walls[index])
      .filter((wall): wall is FoundryVTTWall => !!wall && typeof wall === "object"),
    lights: map.lightIndexes
      .map((index) => lights[index])
      .filter((light): light is FoundryVTTLight => !!light && typeof light === "object"),
    drawings: map.drawingIndexes
      .map((index) => drawings[index])
      .filter((drawing): drawing is FoundryVTTDrawing => !!drawing && typeof drawing === "object"),
  };
}
