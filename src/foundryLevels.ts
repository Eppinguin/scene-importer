import type { FoundryVTTData, FoundryVTTTile } from "./vttTypes";
import {
  getFoundryDocumentLevelIds,
  getFoundryInitialLevel,
  getFoundryLegacyBackgroundPaths,
  getFoundryLevelBackgroundPath,
  getFoundrySceneLevels,
  isOnFoundryLevel,
  type FoundrySceneLevel,
} from "./foundryLevelData.ts";
import { classifyFoundryTileOverlay } from "./foundryOverhead.ts";

export * from "./foundryLevelData.ts";

export type FoundrySceneLevelView = {
  level?: FoundrySceneLevel;
  scene: FoundryVTTData;
};

export const getFoundryTileImagePath = (tile: FoundryVTTTile): string =>
  (tile.texture?.src || tile.img || "").trim();

const isGroundArtwork = (
  scene: FoundryVTTData,
  tile: FoundryVTTTile | string,
): tile is FoundryVTTTile =>
  !!tile &&
  typeof tile === "object" &&
  !!getFoundryTileImagePath(tile) &&
  !tile.hidden &&
  (tile.alpha ?? 1) > 0 &&
  Number.isFinite(tile.width) &&
  (tile.width ?? 0) > 0 &&
  Number.isFinite(tile.height) &&
  (tile.height ?? 0) > 0 &&
  !classifyFoundryTileOverlay(scene, tile);

export const getFoundryLevelViews = (
  scene: FoundryVTTData,
): Array<FoundrySceneLevelView & { level: FoundrySceneLevel }> => {
  const levels = getFoundrySceneLevels(scene);
  const initialId = getFoundryInitialLevel(scene)?._id;
  const legacyBackground = getFoundryLegacyBackgroundPaths(scene)[0];
  return levels.map((level) => {
    const onLevel = <T>(docs: T[] | undefined): T[] | undefined =>
      docs?.filter((doc) => isOnFoundryLevel(doc, level._id));
    return {
      level,
      scene: {
        ...scene,
        // A legacy scene-wide background can serve as the initial floor's map.
        img: level._id === initialId ? legacyBackground : undefined,
        background: level._id === initialId && legacyBackground ? scene.background : undefined,
        foreground: level._id === initialId ? scene.foreground : undefined,
        levels: [level],
        tiles: onLevel(scene.tiles),
        walls: onLevel(scene.walls),
        lights: onLevel(scene.lights),
        drawings: onLevel(scene.drawings),
      },
    };
  });
};

export const splitFoundrySceneByLevel = (scene: FoundryVTTData): FoundrySceneLevelView[] => {
  const views = getFoundryLevelViews(scene);
  if (views.length === 0) return [{ scene }];
  const mapped = views.filter(
    ({ level, scene: floor }) =>
      (level && getFoundryLevelBackgroundPath(level)) ||
      floor.img?.trim() ||
      floor.background?.src?.trim() ||
      (floor.tiles ?? []).some(
        (tile) =>
          isGroundArtwork(floor, tile) && getFoundryDocumentLevelIds(tile).includes(level._id),
      ),
  );
  if (mapped.length > 0) return mapped;
  // Untagged artwork can serve the initial floor when no floor has its own art.
  const initial = views.find(({ level }) => level?._id === scene.initialLevel) ?? views[0];
  return (initial.scene.tiles ?? []).some((tile) => isGroundArtwork(initial.scene, tile))
    ? [initial]
    : [];
};

export const getFoundryImageStem = (path: string): string =>
  (path.split(/[\\/]/).pop() ?? "")
    .replace(/\.[^.]+$/, "")
    .trim()
    .toLowerCase();

export const findFoundryLevelViewsForImage = (
  scene: FoundryVTTData,
  imageName: string,
): FoundrySceneLevelView[] => {
  const stem = getFoundryImageStem(imageName);
  if (!stem) return [];
  return getFoundryLevelViews(scene).filter(({ level, scene: floor }) => {
    const paths = [
      level && getFoundryLevelBackgroundPath(level),
      floor.img,
      floor.background?.src,
      ...(floor.tiles ?? [])
        .filter((tile) => isGroundArtwork(floor, tile))
        .map(getFoundryTileImagePath),
    ];
    return paths.some((path) => path && getFoundryImageStem(path) === stem);
  });
};

/** Resolve an image to a unique floor, or leave multi-floor ambiguity to the caller. */
export const pickFoundryLevelViewForImage = (
  scene: FoundryVTTData,
  imageName: string,
): FoundrySceneLevelView | null => {
  const matches = findFoundryLevelViewsForImage(scene, imageName);
  if (matches.length === 1) return matches[0];
  const views = getFoundryLevelViews(scene);
  return views.length === 1 ? views[0] : null;
};
