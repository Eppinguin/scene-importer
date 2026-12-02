import {
  getFoundryDocumentLevelIds,
  getFoundryInitialLevel,
  getFoundrySceneLevels,
  isOnFoundryLevel,
  type FoundrySceneLevel,
} from "./foundryLevels.ts";
import type { FoundrySceneMapSource } from "./foundryZip.ts";
import { getImagePlacementScale } from "./mapLayout.ts";
import type { FoundryVTTData } from "./vttTypes.ts";

type ArtworkLayer = {
  source: FoundrySceneMapSource;
  opacity: number;
};

function collectArtwork(scene: FoundryVTTData, sources: FoundrySceneMapSource[]): ArtworkLayer[] {
  return sources
    .flatMap((source) => {
      if (source.overlay) return [];
      if (source.kind !== "tile") return [{ source, opacity: 1 }];
      const tile = scene.tiles?.[source.sourceIndex];
      const { targetWidth = 0, targetHeight = 0 } = source.placement ?? {};
      if (
        !tile ||
        typeof tile !== "object" ||
        tile.hidden ||
        targetWidth <= 0 ||
        targetHeight <= 0
      ) {
        return [];
      }
      const opacity = tile.alpha ?? 1;
      return opacity > 0 ? [{ source, opacity: Math.min(opacity, 1) }] : [];
    })
    .sort(
      ({ source: a }, { source: b }) =>
        Number(a.kind === "tile") - Number(b.kind === "tile") ||
        (a.placement?.elevation ?? 0) - (b.placement?.elevation ?? 0) ||
        (a.placement?.z ?? 0) - (b.placement?.z ?? 0) ||
        (a.placement?.sort ?? 0) - (b.placement?.sort ?? 0) ||
        a.sourceIndex - b.sourceIndex,
    );
}

export function planFoundryFloorArtwork(
  scene: FoundryVTTData,
  allSources: FoundrySceneMapSource[],
  level: FoundrySceneLevel,
  floor: FoundryVTTData,
  floorSources: FoundrySceneMapSource[],
): { anchor: FoundrySceneMapSource; layers: ArtworkLayer[] } | null {
  const visible = level.visibility?.levels;
  if (!Array.isArray(visible) || !visible.length) return null;
  const levels = getFoundrySceneLevels(scene);
  const floorIndex = levels.findIndex(({ _id }) => _id === level._id);
  if (floorIndex <= 0) return null;
  const lowerLevels = levels.slice(0, floorIndex).filter(({ _id }) => visible.includes(_id));
  if (lowerLevels.length === 0) return null;

  const floorArt = collectArtwork(floor, floorSources);
  if (!floorArt.length) return null;
  const lowerArt = collectArtwork(scene, allSources);
  const initialId = getFoundryInitialLevel(scene)?._id;
  const layers = lowerLevels.map((): ArtworkLayer[] => []);
  for (const layer of lowerArt) {
    const { source } = layer;
    const tile = scene.tiles?.[source.sourceIndex];
    if (source.kind === "tile" && isOnFoundryLevel(tile, level._id)) continue;
    const ids = source.kind === "tile" ? getFoundryDocumentLevelIds(tile) : [];
    // A shared tile is already on the active floor or is drawn once on its
    // highest explicitly visible lower floor.
    for (let index = lowerLevels.length - 1; index >= 0; index--) {
      const id = lowerLevels[index]._id;
      if (
        source.id === `level:${id}` ||
        (source.id.startsWith("background:") && id === initialId) ||
        ids.includes(id)
      ) {
        layers[index].push(layer);
        break;
      }
    }
  }
  const underlay = layers.flat();
  return underlay.length
    ? {
        anchor: (floorArt.find(({ source }) => source.id === `level:${level._id}`) ?? floorArt[0])
          .source,
        layers: [...underlay, ...floorArt],
      }
    : null;
}

export function layoutFoundryFloorArtwork(
  scene: Pick<FoundryVTTData, "width" | "height">,
  artwork: ArtworkLayer[],
) {
  const layers = artwork.map((layer) => {
    const {
      x = 0,
      y = 0,
      targetWidth,
      targetHeight,
      rotation = 0,
      scaleX: textureScaleX,
      scaleY: textureScaleY,
    } = layer.source.placement ?? {};
    const width = targetWidth ?? scene.width;
    const height = targetHeight ?? scene.height;
    const scaleX = getImagePlacementScale(textureScaleX, targetWidth);
    const scaleY = getImagePlacementScale(textureScaleY, targetHeight);
    const radians = (rotation * Math.PI) / 180;
    const cos = Math.abs(Math.cos(radians));
    const sin = Math.abs(Math.sin(radians));
    const halfWidth = Math.abs(width * scaleX) / 2;
    const halfHeight = Math.abs(height * scaleY) / 2;
    return {
      ...layer,
      width,
      height,
      radians,
      scaleX,
      scaleY,
      centerX: x + width / 2,
      centerY: y + height / 2,
      extentX: cos * halfWidth + sin * halfHeight,
      extentY: sin * halfWidth + cos * halfHeight,
    };
  });
  const x = Math.floor(Math.min(...layers.map((layer) => layer.centerX - layer.extentX)));
  const y = Math.floor(Math.min(...layers.map((layer) => layer.centerY - layer.extentY)));
  const width = Math.ceil(Math.max(...layers.map((layer) => layer.centerX + layer.extentX))) - x;
  const height = Math.ceil(Math.max(...layers.map((layer) => layer.centerY + layer.extentY))) - y;
  if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) {
    throw new Error("Invalid Foundry floor artwork bounds.");
  }
  return { layers, frame: { x, y, width, height } };
}
