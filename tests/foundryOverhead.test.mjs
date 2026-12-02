import assert from "node:assert/strict";
import test from "node:test";
import { classifyFoundryTileOverlay, getFoundryOcclusionModes } from "../src/foundryOverhead.ts";
import { buildFoundryScenePlan } from "../src/foundryScenePlan.ts";
import { getFoundrySceneMapImagePaths, getFoundrySceneMapSources } from "../src/foundryZip.ts";

const tile = (extra = {}) => ({
  _id: "roof",
  x: 0,
  y: 0,
  width: 1000,
  height: 800,
  texture: { src: "roof.webp" },
  ...extra,
});
const scene = (extra = {}) => ({
  _id: "inn",
  width: 1000,
  height: 800,
  grid: { size: 100 },
  background: { src: "inn.webp" },
  ...extra,
});
const v9 = scene();
const v11 = scene({ _stats: { coreVersion: "11.315" } });
const v13 = scene({ _stats: { coreVersion: "13.345" }, foregroundElevation: 20 });
const v14 = scene({ _stats: { coreVersion: "14.350" } });

test("the same occlusion number means different modes before and in v14", () => {
  // 4 is VISION up to v13, RADIAL in v14; 2 was ROOF in v9, SURFACE in v14.
  assert.deepEqual(getFoundryOcclusionModes(v13, tile({ occlusion: { mode: 4 } })), ["vision"]);
  assert.deepEqual(getFoundryOcclusionModes(v14, tile({ occlusion: { mode: 4 } })), ["radial"]);
  assert.deepEqual(getFoundryOcclusionModes(v9, tile({ occlusion: { mode: 2 } })), ["roof"]);
  assert.deepEqual(getFoundryOcclusionModes(v14, tile({ occlusion: { mode: 2 } })), ["surface"]);
  // v14 modes combine.
  assert.deepEqual(getFoundryOcclusionModes(v14, tile({ occlusion: { mode: 9 } })), [
    "fade",
    "vision",
  ]);
  // The v10–v11 roof flag restricts light and weather; it doesn't hide the tile.
  assert.deepEqual(getFoundryOcclusionModes(v11, tile({ roof: true, occlusion: { mode: 0 } })), []);
});

test("overhead tiles are told apart per Foundry version", () => {
  // v9–v11: the overhead flag.
  assert.equal(
    classifyFoundryTileOverlay(v11, tile({ overhead: false, occlusion: { mode: 1 } })),
    null,
  );
  assert.equal(
    classifyFoundryTileOverlay(v11, tile({ overhead: true, occlusion: { mode: 4 } })).layer,
    "FOG",
  );
  assert.equal(
    classifyFoundryTileOverlay(v11, tile({ overhead: true, occlusion: { mode: 0 } })).layer,
    "ATTACHMENT",
  );
  // From v12: any elevation above the tokens' floor, with or without occlusion.
  assert.equal(
    classifyFoundryTileOverlay(v13, tile({ elevation: 0, occlusion: { mode: 4 } })),
    null,
  );
  assert.equal(
    classifyFoundryTileOverlay(v13, tile({ elevation: 5, occlusion: { mode: 0 } })).layer,
    "ATTACHMENT",
  );
  assert.equal(classifyFoundryTileOverlay(v14, tile({ elevation: 10 })).layer, "ATTACHMENT");
  assert.deepEqual(
    classifyFoundryTileOverlay(v14, tile({ elevation: 10, occlusion: { mode: 8 } })),
    { layer: "FOG", source: "tile", occlusionModes: ["vision"] },
  );
});

test("v14 tiles are compared against their own floor", () => {
  const tower = scene({
    _stats: { coreVersion: "14.350" },
    levels: [
      { _id: "g", elevation: { bottom: 0, top: 10 } },
      { _id: "u", elevation: { bottom: 10, top: 20 } },
    ],
  });
  // The upper floor's map tile sits at its floor: a map, not a roof.
  assert.equal(classifyFoundryTileOverlay(tower, tile({ elevation: 10, levels: ["u"] })), null);
  // The same elevation on the ground floor is above its tokens.
  assert.equal(
    classifyFoundryTileOverlay(tower, tile({ elevation: 10, levels: ["g"] })).layer,
    "ATTACHMENT",
  );
});

test("foreground and roofs come after the maps and can be left out", () => {
  const inn = scene({
    _stats: { coreVersion: "13.345" },
    foreground: "canopy.webp",
    foregroundElevation: 20,
    tiles: [
      tile({ elevation: 20, occlusion: { mode: 4 } }),
      tile({ _id: "rug", width: 200, texture: { src: "rug.webp" } }),
    ],
  });
  assert.deepEqual(
    getFoundrySceneMapSources(inn).map((source) => [source.id, source.overlay?.layer]),
    [
      ["background:inn.webp", undefined],
      ["rug", undefined],
      ["foreground:canopy.webp", "ATTACHMENT"],
      ["roof", "FOG"],
    ],
  );
  assert.deepEqual(
    getFoundrySceneMapSources(inn, { includeOverlays: false }).map((source) => source.id),
    ["background:inn.webp", "rug"],
  );
  assert.deepEqual(getFoundrySceneMapImagePaths(inn, { includeOverlays: false }), [
    "inn.webp",
    "rug.webp",
  ]);
});

test("a v14 level foreground is an overlay of that level", () => {
  const tower = scene({
    background: undefined,
    levels: [{ _id: "g", background: { src: "g.webp" }, foreground: { src: "trees.webp" } }],
  });
  assert.deepEqual(
    getFoundrySceneMapSources(tower).map((source) => [source.id, source.overlay?.source]),
    [
      ["level:g", undefined],
      ["level-foreground:g", "foreground"],
    ],
  );
});

test("a scene-wide canopy does not merge maps that sit side by side", () => {
  const twoMaps = scene({
    _stats: { coreVersion: "11.315" },
    background: undefined,
    width: 2000,
    tiles: [
      tile({ _id: "left", width: 900, texture: { src: "left.webp" } }),
      tile({ _id: "right", x: 1100, width: 900, texture: { src: "right.webp" } }),
      tile({ _id: "canopy", width: 2000, overhead: true, texture: { src: "canopy.webp" } }),
    ],
  });
  const plan = buildFoundryScenePlan(twoMaps);
  assert.deepEqual(
    plan.maps.map((map) => map.layers.map((layer) => layer.id)),
    [["left"], ["right"]],
  );
});
