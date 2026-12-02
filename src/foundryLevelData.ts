import type { FoundryLevelIds, FoundryVTTData, FoundryVTTLevel } from "./vttTypes";

export type FoundrySceneLevel = FoundryVTTLevel & { _id: string };

const finiteNumber = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) ? value : 0;

/** Levels of a Foundry v14 scene, bottom floor first. Empty before v14. */
export const getFoundrySceneLevels = (scene: FoundryVTTData): FoundrySceneLevel[] => {
  if (!Array.isArray(scene.levels)) return [];
  return scene.levels
    .filter(
      (level): level is FoundrySceneLevel =>
        !!level && typeof level === "object" && typeof level._id === "string" && !!level._id,
    )
    .map((level, index) => ({ level, index }))
    .sort(
      (left, right) =>
        (left.level.elevation?.bottom ?? 0) - (right.level.elevation?.bottom ?? 0) ||
        (left.level.sort ?? 0) - (right.level.sort ?? 0) ||
        left.index - right.index,
    )
    .map(({ level }) => level);
};

export const getFoundryLevelBackgroundPath = (level: FoundryVTTLevel): string =>
  (level.background?.src ?? "").trim();

export const getFoundryInitialLevel = (scene: FoundryVTTData): FoundrySceneLevel | undefined => {
  const levels = getFoundrySceneLevels(scene);
  return levels.find(({ _id }) => _id === scene.initialLevel) ?? levels[0];
};

export const getFoundryLegacyBackgroundPaths = (scene: FoundryVTTData): string[] => {
  const initial = getFoundryInitialLevel(scene);
  if (initial && getFoundryLevelBackgroundPath(initial)) return [];
  const paths = [scene.img?.trim(), scene.background?.src?.trim()].filter(
    (path): path is string => !!path,
  );
  // V14 has one background per floor. A migrated scene-level image can only
  // supply the initial floor's background when that floor has none of its own.
  return initial ? paths.slice(0, 1) : [...new Set(paths)];
};

// Same rule as getFoundryBackgroundShift: a legacy shiftX/shiftY wins when set.
export const getFoundryLevelBackgroundShift = (
  scene: FoundryVTTData,
  level: FoundryVTTLevel,
): { x: number; y: number } => ({
  x: finiteNumber(scene.shiftX) || finiteNumber(level.textures?.offsetX),
  y: finiteNumber(scene.shiftY) || finiteNumber(level.textures?.offsetY),
});

/**
 * The levels a placeable is tagged with. Untagged placeables (and everything
 * before v14) return an empty list and are treated as belonging to every level.
 */
export const getFoundryDocumentLevelIds = (doc: unknown): string[] => {
  const levels = (doc as { levels?: FoundryLevelIds } | null)?.levels;
  return Array.isArray(levels) ? levels.filter((id) => typeof id === "string" && id) : [];
};

export const isOnFoundryLevel = (doc: unknown, levelId: string): boolean => {
  const ids = getFoundryDocumentLevelIds(doc);
  return ids.length === 0 || ids.includes(levelId);
};
