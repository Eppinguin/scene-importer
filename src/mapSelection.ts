/**
 * Helpers for reconciling what the GM picked in Owlbear's map picker with
 * the maps the importer uploaded. Kept free of OBR so it can be unit tested.
 */

export interface PreparedSelectionEntry {
  /** Upload shared by several maps (the same image used twice) has one asset key. */
  assetSelectionKey: string;
  displayName: string;
  sceneName?: string;
  /** Maps with the same key come from the same source scene. */
  groupKey?: string;
  /** This map carries the scene's walls, lights and drawings. */
  carriesFeatures: boolean;
  isOverlay?: boolean;
}

export interface MapSelectionReview {
  hasMatchedMaps: boolean;
  /** Uploaded maps that were not picked, one per uploaded image. */
  missing: { name: string; sceneName?: string }[];
  /** Source scenes none of whose maps were picked; they would be left out entirely. */
  scenesLeftOut: string[];
  /** Unpicked maps whose walls and lights have no picked map to move to. */
  featuresDropped: string[];
  /** Picked images that were not part of this import. */
  extra: { name: string }[];
}

export type MapSelectionDecision =
  | { action: "pick-missing" }
  | { action: "continue"; includeExtra: boolean }
  | { action: "cancel" };

// A picker entry can represent several placements of one uploaded image.
export function matchSingleUploadedAsset<
  T extends Pick<PreparedSelectionEntry, "assetSelectionKey">,
>(matches: T[]): T[] {
  const [first] = matches;
  return first && matches.every((entry) => entry.assetSelectionKey === first.assetSelectionKey)
    ? matches
    : [];
}

function getPickedGroundGroups(
  prepared: PreparedSelectionEntry[],
  matchedIndexes: ReadonlySet<number>,
): Set<string> {
  const groups = new Set<string>();
  for (const index of matchedIndexes) {
    const entry = prepared[index];
    if (entry?.groupKey !== undefined && !entry.isOverlay) groups.add(entry.groupKey);
  }
  return groups;
}

export function getRetainedMapIndexes(
  prepared: PreparedSelectionEntry[],
  matchedIndexes: ReadonlySet<number>,
): Set<number> {
  const groundGroups = getPickedGroundGroups(prepared, matchedIndexes);
  return new Set(
    [...matchedIndexes].filter((index) => {
      const entry = prepared[index];
      return (
        entry &&
        (!entry.isOverlay || (entry.groupKey !== undefined && groundGroups.has(entry.groupKey)))
      );
    }),
  );
}

export function buildMapSelectionReview(
  prepared: PreparedSelectionEntry[],
  matchedPreparedIndexes: ReadonlySet<number>,
  extraNames: string[],
): MapSelectionReview {
  const pickedAssets = new Set<string>();
  const pickedGroups = getPickedGroundGroups(prepared, matchedPreparedIndexes);
  matchedPreparedIndexes.forEach((index) => {
    const entry = prepared[index];
    if (!entry) return;
    pickedAssets.add(entry.assetSelectionKey);
  });

  const missing: MapSelectionReview["missing"] = [];
  const reportedAssets = new Set<string>();
  const scenesLeftOut: string[] = [];
  const reportedGroups = new Set<string>();
  prepared.forEach((entry) => {
    if (
      !pickedAssets.has(entry.assetSelectionKey) &&
      !reportedAssets.has(entry.assetSelectionKey)
    ) {
      reportedAssets.add(entry.assetSelectionKey);
      missing.push({ name: entry.displayName, sceneName: entry.sceneName });
    }
    if (
      entry.groupKey !== undefined &&
      !pickedGroups.has(entry.groupKey) &&
      !reportedGroups.has(entry.groupKey)
    ) {
      reportedGroups.add(entry.groupKey);
      scenesLeftOut.push(entry.sceneName ?? entry.displayName);
    }
  });

  // Scenes left out entirely are already reported above.
  const rehomedCarriers = new Set(
    reassignFeatureCarriers(prepared, matchedPreparedIndexes).values(),
  );
  const featuresDropped: string[] = [];
  prepared.forEach((entry, index) => {
    if (!entry.carriesFeatures || matchedPreparedIndexes.has(index) || rehomedCarriers.has(index)) {
      return;
    }
    if (entry.groupKey !== undefined && !pickedGroups.has(entry.groupKey)) return;
    featuresDropped.push(entry.displayName);
  });

  return {
    hasMatchedMaps: getRetainedMapIndexes(prepared, matchedPreparedIndexes).size > 0,
    missing,
    scenesLeftOut,
    featuresDropped,
    extra: extraNames.map((name) => ({ name })),
  };
}

export const selectionNeedsReview = (review: MapSelectionReview): boolean =>
  review.missing.length > 0 || review.extra.length > 0;

export const canContinueMapSelection = (
  review: MapSelectionReview,
  includeExtra: boolean,
): boolean => review.hasMatchedMaps || (includeExtra && review.extra.length > 0);

/**
 * When a scene's feature-carrying map (usually its background) was not
 * picked, hands its walls to the first picked map of the same scene so they
 * are not lost. Returns picked prepared index -> carrier prepared index.
 */
export function reassignFeatureCarriers(
  prepared: PreparedSelectionEntry[],
  matchedPreparedIndexes: ReadonlySet<number>,
): Map<number, number> {
  const reassigned = new Map<number, number>();
  prepared.forEach((carrier, carrierIndex) => {
    if (!carrier.carriesFeatures || carrier.isOverlay || carrier.groupKey === undefined) return;
    if (matchedPreparedIndexes.has(carrierIndex)) return;
    let fallbackIndex: number | undefined;
    for (const index of [...matchedPreparedIndexes].sort((a, b) => a - b)) {
      const entry = prepared[index];
      if (
        entry?.groupKey === carrier.groupKey &&
        !entry.isOverlay &&
        !entry.carriesFeatures &&
        !reassigned.has(index)
      ) {
        fallbackIndex = index;
        break;
      }
    }
    if (fallbackIndex !== undefined) reassigned.set(fallbackIndex, carrierIndex);
  });
  return reassigned;
}
