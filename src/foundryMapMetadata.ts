export const FOUNDRY_MAP_IDENTITY_KEY = "com.eppinguin.scene-importer/foundry-map";

export type FoundryMapIdentity = {
  version: 1;
  sceneId: string;
  logicalMapId: string;
  layerId: string;
  levelId?: string;
  floor?: {
    levelId: string;
    x: number;
    y: number;
    width: number;
    height: number;
    rotation?: number;
  };
};

export const readFoundryMapIdentity = (value: unknown): FoundryMapIdentity | null => {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Partial<FoundryMapIdentity>;
  if (
    candidate.version !== 1 ||
    typeof candidate.sceneId !== "string" ||
    typeof candidate.logicalMapId !== "string" ||
    typeof candidate.layerId !== "string"
  ) {
    return null;
  }
  const floor = candidate.floor;
  return {
    version: 1,
    sceneId: candidate.sceneId,
    logicalMapId: candidate.logicalMapId,
    layerId: candidate.layerId,
    ...(typeof candidate.levelId === "string" ? { levelId: candidate.levelId } : {}),
    ...(floor &&
    typeof floor.levelId === "string" &&
    [floor.x, floor.y, floor.width, floor.height].every(Number.isFinite) &&
    floor.width > 0 &&
    floor.height > 0
      ? {
          floor: {
            ...floor,
            rotation: Number.isFinite(floor.rotation) ? floor.rotation : undefined,
          },
        }
      : {}),
  };
};
