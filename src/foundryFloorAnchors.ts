import type { FoundrySceneLevel } from "./foundryLevels.ts";
import type { FoundryMapIdentity } from "./foundryMapMetadata.ts";
import {
  findFoundryMapLayer,
  type FoundryScenePlan,
  type FoundryVisualLayer,
} from "./foundryScenePlan.ts";

type Anchor = { itemId: string; layer?: FoundryVisualLayer; levelId?: string };

export function resolveFoundryFloorAnchors(
  plan: FoundryScenePlan,
  levels: FoundrySceneLevel[],
  items: { id: string; identity: FoundryMapIdentity | null }[],
  preferred?: Anchor,
): Map<string, Anchor> {
  const preferredIdentity = items.find(({ id }) => id === preferred?.itemId)?.identity;
  const preferredLevelId = preferredIdentity?.floor?.levelId ?? preferredIdentity?.levelId;
  // A world re-export can change the scene ID while keeping its floor and layer IDs.
  // The clicked map can establish which set of placed floors belongs to that export.
  const sourceSceneId =
    preferredIdentity &&
    preferredLevelId &&
    preferred?.layer?.id === preferredIdentity.layerId &&
    (!preferred.levelId || preferred.levelId === preferredLevelId) &&
    findFoundryMapLayer(plan.maps, preferredIdentity.layerId, preferredLevelId)
      ? preferredIdentity.sceneId
      : plan.sceneId;
  const isReexport = sourceSceneId !== plan.sceneId;
  const resolved = new Map<string, Anchor>();
  for (const level of levels) {
    const candidates = items.flatMap(({ id, identity }) => {
      const explicitlyOnFloor = identity?.floor?.levelId ?? identity?.levelId;
      if (identity?.sceneId === sourceSceneId) {
        if (explicitlyOnFloor && explicitlyOnFloor !== level._id) return [];
        const match = findFoundryMapLayer(
          plan.maps,
          identity.layerId,
          level._id,
          identity.logicalMapId,
        );
        if (identity.floor && (!isReexport || match)) {
          return [{ itemId: id, layerId: identity.layerId, layer: match?.layer, priority: 0 }];
        }
        if (
          match &&
          (explicitlyOnFloor ||
            (match.layer.levelIds.length === 1 && match.layer.levelIds[0] === level._id))
        ) {
          const { layer, map } = match;
          const priority =
            layer.kind === "background" ? 1 : layer.id === map.primaryLayer.id ? 2 : 3;
          return [{ itemId: id, layerId: layer.id, layer, priority }];
        }
        return [];
      }
      // The selected logical map can identify a floor even if its art is shared.
      const manualLevelId =
        preferred?.levelId ??
        (preferred?.layer?.levelIds.length === 1 ? preferred.layer.levelIds[0] : undefined);
      if (
        !identity &&
        preferred?.layer &&
        preferred?.itemId === id &&
        manualLevelId === level._id
      ) {
        return [{ ...preferred, layerId: preferred.layer.id, priority: 4 }];
      }
      return [];
    });
    candidates.sort(
      (a, b) =>
        a.priority - b.priority ||
        (a.layer?.orderIndex ?? -1) - (b.layer?.orderIndex ?? -1) ||
        a.layerId.localeCompare(b.layerId),
    );
    const best = candidates[0];
    if (!best) continue;
    const duplicates = candidates.filter(({ layerId }) => layerId === best.layerId);
    const anchor =
      duplicates.length === 1
        ? best
        : duplicates.find(({ itemId }) => itemId === preferred?.itemId);
    if (anchor) resolved.set(level._id, anchor);
  }
  return resolved;
}
