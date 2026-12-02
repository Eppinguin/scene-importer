import assert from "node:assert/strict";
import test from "node:test";
import {
  buildMapSelectionReview,
  canContinueMapSelection,
  getRetainedMapIndexes,
  matchSingleUploadedAsset,
  reassignFeatureCarriers,
  selectionNeedsReview,
} from "../src/mapSelection.ts";

const entry = (asset, name, groupKey, carriesFeatures = false) => ({
  assetSelectionKey: asset,
  displayName: name,
  sceneName: groupKey,
  groupKey,
  carriesFeatures,
});

// Two scenes: "Tavern" (background + tile) and "Sewer" (background only).
const prepared = [
  entry("a1", "Tavern", "Tavern", true),
  entry("a2", "Tavern (2)", "Tavern"),
  entry("a3", "Sewer", "Sewer", true),
];

test("a complete pick needs no review", () => {
  const review = buildMapSelectionReview(prepared, new Set([0, 1, 2]), []);
  assert.equal(selectionNeedsReview(review), false);
});

test("lists missing maps and the scenes they would drop", () => {
  const review = buildMapSelectionReview(prepared, new Set([1]), ["old-cave"]);
  assert.deepEqual(
    review.missing.map((item) => item.name),
    ["Tavern", "Sewer"],
  );
  assert.deepEqual(review.scenesLeftOut, ["Sewer"]);
  assert.deepEqual(review.extra, [{ name: "old-cave" }]);
  assert.equal(selectionNeedsReview(review), true);
});

test("continuing requires a matched map or an explicitly included extra", () => {
  const extrasOnly = buildMapSelectionReview(prepared, new Set(), ["old-cave"]);
  assert.equal(canContinueMapSelection(extrasOnly, false), false);
  assert.equal(canContinueMapSelection(extrasOnly, true), true);

  const matched = buildMapSelectionReview(prepared, new Set([1]), ["old-cave"]);
  assert.equal(canContinueMapSelection(matched, false), true);
});

test("a roof cannot retain a floor or carry its features without a ground map", () => {
  const floors = [
    entry("a", "Ground", "Upper Floor", true),
    { ...entry("b", "Roof", "Upper Floor"), isOverlay: true },
    entry("c", "Alternate Tile", "Upper Floor"),
    entry("d", "Dungeon", "Dungeon", true),
  ];
  const roofOnly = new Set([1]);
  const roofReview = buildMapSelectionReview(floors, roofOnly, []);
  assert.equal(roofReview.hasMatchedMaps, false);
  assert.deepEqual(roofReview.scenesLeftOut, ["Upper Floor", "Dungeon"]);
  assert.deepEqual([...reassignFeatureCarriers(floors, roofOnly)], []);
  assert.deepEqual([...getRetainedMapIndexes(floors, new Set([1, 3]))], [3]);

  const roofAndAlternate = new Set([1, 2]);
  assert.deepEqual([...getRetainedMapIndexes(floors, roofAndAlternate)], [1, 2]);
  assert.deepEqual([...reassignFeatureCarriers(floors, roofAndAlternate)], [[2, 0]]);
});

test("an image shared by several maps is reported once", () => {
  const shared = [entry("same", "Cave", "A", true), entry("same", "Cave", "B", true)];
  const review = buildMapSelectionReview(shared, new Set(), []);
  assert.equal(review.missing.length, 1);
  assert.deepEqual(review.scenesLeftOut, ["A", "B"]);
});

test("walls move to another picked map of the same scene", () => {
  const carriers = reassignFeatureCarriers(prepared, new Set([1, 2]));
  assert.deepEqual([...carriers], [[1, 0]]);
});

test("walls stay put when their map was picked or the scene has nothing picked", () => {
  assert.equal(reassignFeatureCarriers(prepared, new Set([0, 1, 2])).size, 0);
  assert.equal(reassignFeatureCarriers(prepared, new Set([2])).size, 0);
});

test("reports walls that have no picked map to move to", () => {
  const paired = [entry("p1", "Crypt", undefined, true), entry("p2", "Tower", undefined, true)];
  const review = buildMapSelectionReview(paired, new Set([1]), []);
  assert.deepEqual(review.scenesLeftOut, []);
  assert.deepEqual(review.featuresDropped, ["Crypt"]);
});

test("walls handed to another map of the scene are not reported as dropped", () => {
  const review = buildMapSelectionReview(prepared, new Set([1, 2]), []);
  assert.deepEqual(review.featuresDropped, []);
  assert.deepEqual(buildMapSelectionReview(prepared, new Set([0, 1]), []).featuresDropped, []);
});

test("matching a shared upload by name restores every floor placement", () => {
  const ground = entry("shared", "Ground", "ground");
  const upper = entry("shared", "Upper", "upper");
  assert.deepEqual(matchSingleUploadedAsset([ground, upper]), [ground, upper]);
  assert.deepEqual(matchSingleUploadedAsset([ground, entry("other", "Other", "upper")]), []);
});
