import { getFoundryDocumentLevelIds, getFoundrySceneLevels } from "./foundryLevelData.ts";
import type { FoundryVTTData, FoundryVTTTile } from "./vttTypes";

export const FOUNDRY_OVERLAY_METADATA_KEY = "com.eppinguin.scene-importer/foundry-overlay";

/**
 * How an image drawn above tokens in Foundry is placed in Owlbear:
 * - ATTACHMENT: always shown above tokens (foreground, overhead tiles without occlusion).
 * - FOG: hidden where tokens can see, which reveals the room under a roof.
 *   Exact for Foundry's vision occlusion, an approximation for the others.
 */
export type FoundryOverlay = {
  layer: "ATTACHMENT" | "FOG";
  source: "foreground" | "tile";
  /** Foundry's occlusion modes for the tile, kept so the original intent isn't lost. */
  occlusionModes: string[];
};

export type FoundryOcclusionMode = "fade" | "surface" | "radial" | "vision" | "roof";

const finite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

/** Major Foundry version that saved the scene, when it can be told. */
export const getFoundryGeneration = (scene: FoundryVTTData): number | null => {
  const major = Number.parseInt(scene._stats?.coreVersion ?? "", 10);
  if (Number.isFinite(major)) return major;
  return Array.isArray(scene.levels) ? 14 : null;
};

// v9–v13 store one mode. ROOF (2) only existed in v9.
const LEGACY_OCCLUSION_MODES: Record<number, FoundryOcclusionMode> = {
  1: "fade",
  2: "roof",
  3: "radial",
  4: "vision",
};

// v14 stores combinable bit flags, and reuses 2 and 4 for other modes.
const V14_OCCLUSION_FLAGS: Array<[number, FoundryOcclusionMode]> = [
  [1, "fade"],
  [2, "surface"],
  [4, "radial"],
  [8, "vision"],
];

export const getFoundryOcclusionModes = (
  scene: FoundryVTTData,
  tile: FoundryVTTTile,
): FoundryOcclusionMode[] => {
  const mode = tile.occlusion?.mode;
  const modes: FoundryOcclusionMode[] = [];
  if (finite(mode) && mode > 0) {
    if ((getFoundryGeneration(scene) ?? 0) >= 14) {
      for (const [flag, name] of V14_OCCLUSION_FLAGS) {
        if (mode & flag) modes.push(name);
      }
    } else if (LEGACY_OCCLUSION_MODES[mode]) {
      modes.push(LEGACY_OCCLUSION_MODES[mode]);
    }
  }
  return modes;
};

// The elevation tokens stand on: the bottom of the tile's v14 level (the
// lowest one for untagged tiles), or 0 before levels.
const getTokenFloorElevation = (scene: FoundryVTTData, tile: FoundryVTTTile): number => {
  const levels = getFoundrySceneLevels(scene);
  if (levels.length === 0) return 0;
  const tileLevelIds = getFoundryDocumentLevelIds(tile);
  const tileLevels = levels.filter((level) => tileLevelIds.includes(level._id));
  const bottoms = (tileLevels.length > 0 ? tileLevels : levels).map((level) =>
    finite(level.elevation?.bottom) ? level.elevation.bottom : 0,
  );
  return Math.min(...bottoms);
};

const isOverheadTile = (scene: FoundryVTTData, tile: FoundryVTTTile): boolean => {
  // v9–v11 flag overhead tiles directly.
  if (typeof tile.overhead === "boolean") return tile.overhead;
  // From v12 Foundry draws by elevation: a tile above the tokens' floor is
  // drawn over them, with or without occlusion.
  return finite(tile.elevation) && tile.elevation > getTokenFloorElevation(scene, tile);
};

/**
 * Null for tiles drawn below tokens, which import as maps. Occlusion only
 * decides how an overhead tile is hidden; Owlbear can hide it where tokens
 * see (vision, exact) or not at all, so the other modes are approximated.
 */
export const classifyFoundryTileOverlay = (
  scene: FoundryVTTData,
  tile: FoundryVTTTile,
): FoundryOverlay | null => {
  if (!isOverheadTile(scene, tile)) return null;
  const occlusionModes = getFoundryOcclusionModes(scene, tile);
  return {
    layer: occlusionModes.length > 0 ? "FOG" : "ATTACHMENT",
    source: "tile",
    occlusionModes,
  };
};

export const FOUNDRY_FOREGROUND_OVERLAY: FoundryOverlay = {
  layer: "ATTACHMENT",
  source: "foreground",
  occlusionModes: [],
};
