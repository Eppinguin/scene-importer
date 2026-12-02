import assert from "node:assert/strict";
import test from "node:test";
import {
  findFoundryLevelViewsForImage,
  getFoundryLevelViews,
  pickFoundryLevelViewForImage,
  splitFoundrySceneByLevel,
} from "../src/foundryLevels.ts";
import { layoutFoundryFloorArtwork, planFoundryFloorArtwork } from "../src/foundryFloorArtwork.ts";
import { readFoundryMapIdentity } from "../src/foundryMapMetadata.ts";
import { resolveFoundryFloorAnchors } from "../src/foundryFloorAnchors.ts";
import {
  buildFoundryScenePlan,
  findFoundryMapLayer,
  selectFoundryLogicalMapFeatures,
} from "../src/foundryScenePlan.ts";
import { getFoundrySceneMapImagePaths, getFoundrySceneMapSources } from "../src/foundryZip.ts";

const wall = (id, x, levels) => ({ _id: id, c: [x, 100, x, 500], door: 0, levels });

// A Foundry v14 scene: no img/background, two floors stacked in one frame.
const v14Scene = () => ({
  _id: "tower",
  name: "Tower",
  width: 1000,
  height: 800,
  padding: 0,
  grid: { size: 100 },
  initialLevel: "ground",
  levels: [
    {
      _id: "upper",
      name: "Upper Floor",
      sort: 1,
      elevation: { bottom: 10, top: 20 },
      background: { src: "maps/upper.webp" },
      textures: {},
    },
    {
      _id: "ground",
      name: "Ground Floor",
      sort: 0,
      elevation: { bottom: 0, top: 10 },
      background: { src: "maps/ground.webp" },
      textures: {},
    },
  ],
  walls: [wall("g1", 200, ["ground"]), wall("u1", 300, ["upper"]), wall("both", 400, [])],
  lights: [{ _id: "l1", x: 500, y: 400, config: { bright: 10 }, levels: ["upper"] }],
});

test("v14 level backgrounds are found as maps, bottom floor first", () => {
  const scene = v14Scene();
  assert.deepEqual(getFoundrySceneMapImagePaths(scene), ["maps/ground.webp", "maps/upper.webp"]);
  assert.deepEqual(
    getFoundrySceneMapSources(scene).map((source) => [source.id, source.placement.elevation]),
    [
      ["level:ground", 0],
      ["level:upper", 10],
    ],
  );
});

test("each v14 level is its own logical map with only its own walls and lights", () => {
  const plan = buildFoundryScenePlan(v14Scene());
  assert.deepEqual(
    plan.maps.map((map) => map.label),
    ["Ground Floor", "Upper Floor"],
  );
  const [ground, upper] = plan.maps;
  // Walls 0 (ground) and 2 (untagged) on the ground floor, 1 and 2 upstairs.
  assert.deepEqual(ground.wallIndexes, [0, 2]);
  assert.deepEqual(upper.wallIndexes, [1, 2]);
  assert.deepEqual(ground.lightIndexes, []);
  assert.deepEqual(upper.lightIndexes, [0]);
  assert.deepEqual(plan.ambiguousWallIndexes, []);
});

test("an untagged tile covering both floors does not merge them", () => {
  const scene = {
    ...v14Scene(),
    tiles: [{ _id: "roof", x: 0, y: 0, width: 1000, height: 800, texture: { src: "roof.webp" } }],
  };
  const plan = buildFoundryScenePlan(scene);
  assert.equal(plan.maps.length, 2);
});

test("shared ground artwork keeps each floor's selected-map features separate", () => {
  const scene = v14Scene();
  scene.tiles = [
    {
      _id: "shared",
      x: 0,
      y: 0,
      width: 1000,
      height: 800,
      texture: { src: "maps/shared.webp" },
      levels: ["ground", "upper"],
    },
  ];

  const plan = buildFoundryScenePlan(scene);
  const [ground, upper] = plan.maps;
  assert.deepEqual(
    plan.maps.map(({ levelIds }) => levelIds),
    [["ground"], ["upper"]],
  );
  assert.ok(plan.maps.every(({ layers }) => layers.some(({ id }) => id === "shared")));
  assert.equal(findFoundryMapLayer(plan.maps, "shared"), undefined);
  assert.equal(findFoundryMapLayer(plan.maps, "shared", "upper", ground.id).map.id, upper.id);
  assert.deepEqual(
    selectFoundryLogicalMapFeatures(scene, ground, "selected-map").walls.map(({ _id }) => _id),
    ["g1", "both"],
  );
  assert.deepEqual(
    selectFoundryLogicalMapFeatures(scene, upper, "selected-map").walls.map(({ _id }) => _id),
    ["u1", "both"],
  );

  scene.levels.forEach((level) => {
    level.background = {};
  });
  const tileOnly = buildFoundryScenePlan(scene);
  assert.equal(new Set(tileOnly.maps.map(({ id }) => id)).size, 2);
});

test("splitting a v14 scene keeps each floor's placeables and untagged ones on every floor", () => {
  const views = splitFoundrySceneByLevel(v14Scene());
  assert.deepEqual(
    views.map((view) => [view.level._id, view.scene.walls.map((w) => w._id)]),
    [
      ["ground", ["g1", "both"]],
      ["upper", ["u1", "both"]],
    ],
  );
  assert.deepEqual(getFoundrySceneMapImagePaths(views[1].scene), ["maps/upper.webp"]);
});

test("scenes without several mapped levels are not split", () => {
  const legacy = { width: 1000, height: 800, grid: 100, img: "map.webp" };
  assert.deepEqual(splitFoundrySceneByLevel(legacy), [{ scene: legacy }]);
});

test("a floor drawn only with tiles still splits from the others", () => {
  const scene = v14Scene();
  scene.levels[0].background = {};
  scene.tiles = [
    {
      _id: "attic",
      x: 0,
      y: 0,
      width: 1000,
      height: 800,
      texture: { src: "maps/attic.webp", scaleX: -1, scaleY: -1 },
      levels: ["upper"],
    },
  ];
  const views = splitFoundrySceneByLevel(scene);
  assert.deepEqual(
    views.map((view) => [view.level._id, getFoundrySceneMapImagePaths(view.scene)]),
    [
      ["ground", ["maps/ground.webp"]],
      ["upper", ["maps/attic.webp"]],
    ],
  );
  const plan = buildFoundryScenePlan(scene);
  assert.equal(plan.maps.length, 2);
  const upper = plan.maps.find(({ levelIds }) => levelIds.includes("upper"));
  assert.equal(upper.primaryLayer.footprint.mirrorX, true);
  assert.equal(upper.primaryLayer.footprint.mirrorY, true);
});

test("an image paired with a v14 scene picks the floor with that file name", () => {
  const scene = v14Scene();
  assert.equal(pickFoundryLevelViewForImage(scene, "Upper.png").level._id, "upper");
  assert.equal(pickFoundryLevelViewForImage(scene, "tower.png"), null);
  scene.levels = [scene.levels[1]];
  assert.equal(pickFoundryLevelViewForImage(scene, "tower.png").level._id, "ground");
  assert.equal(
    pickFoundryLevelViewForImage({ width: 1, height: 1, grid: 100, img: "a.webp" }, "a.png"),
    null,
  );
});

test("floor artwork includes only explicitly visible lower floors and draws shared tiles once", () => {
  const scene = v14Scene();
  const upper = scene.levels[0];
  upper.visibility = { levels: ["ground", "higher", "unknown"] };
  scene.levels[1].foreground = { src: "ground-roof.webp" };
  scene.levels.push(
    { _id: "cellar", elevation: { bottom: -10 }, background: { src: "cellar.webp" } },
    { _id: "higher", elevation: { bottom: 20 }, background: { src: "higher.webp" } },
  );
  const tile = (id, levels, attributes) => ({
    _id: id,
    levels,
    x: 0,
    y: 0,
    width: 1000,
    height: 800,
    texture: { src: `${id}.webp` },
    ...attributes,
  });
  scene.tiles = [
    tile("shared", ["ground", "upper"]),
    tile("detail", ["ground"], { alpha: 0.5 }),
    tile("secret", ["ground"], { hidden: true }),
  ];
  const floor = splitFoundrySceneByLevel(scene).find(({ level }) => level._id === upper._id).scene;
  const allSources = getFoundrySceneMapSources(scene);
  const floorSources = getFoundrySceneMapSources(floor);
  const plan = planFoundryFloorArtwork(scene, allSources, upper, floor, floorSources);
  assert.equal(plan.anchor.id, "level:upper");
  assert.deepEqual(
    plan.layers.map(({ source, opacity }) => [source.id, opacity]),
    [
      ["level:ground", 1],
      ["detail", 0.5],
      ["level:upper", 1],
      ["shared", 1],
    ],
  );
  for (const visibility of [undefined, { levels: [] }, { levels: ["higher"] }]) {
    assert.equal(
      planFoundryFloorArtwork(scene, allSources, { ...upper, visibility }, floor, floorSources),
      null,
    );
  }
});

test("floor artwork preserves scene coordinates for shifted tile-only floors", () => {
  const scene = v14Scene();
  const upper = scene.levels[0];
  upper.background = {};
  upper.visibility = { levels: ["ground"] };
  scene.tiles = [
    {
      _id: "attic",
      levels: ["upper"],
      x: -100,
      y: 900,
      width: 150,
      height: 75,
      rotation: 90,
      texture: { src: "attic.webp" },
    },
  ];
  const [, { scene: floor }] = splitFoundrySceneByLevel(scene);
  const plan = planFoundryFloorArtwork(
    scene,
    getFoundrySceneMapSources(scene),
    upper,
    floor,
    getFoundrySceneMapSources(floor),
  );
  assert.equal(plan.anchor.id, "attic");
  const { frame } = layoutFoundryFloorArtwork(scene, plan.layers);
  assert.deepEqual(frame, { x: -63, y: 0, width: 1063, height: 1013 });
});

test("composited tiles preserve declared dimensions and texture mirroring", () => {
  const scene = v14Scene();
  scene.tiles = [
    {
      _id: "mirrored",
      x: 25,
      y: 50,
      width: 400,
      height: 200,
      texture: { src: "mirrored.webp", scaleX: -2, scaleY: 3 },
    },
  ];
  const source = getFoundrySceneMapSources(scene).find(({ id }) => id === "mirrored");
  const {
    layers: [layer],
    frame,
  } = layoutFoundryFloorArtwork(scene, [{ source, opacity: 1 }]);

  assert.deepEqual(frame, { x: 25, y: 50, width: 400, height: 200 });
  assert.equal(layer.scaleX, -1);
  assert.equal(layer.scaleY, 1);
});

test("floor image inference exposes ambiguous filenames instead of choosing the first floor", () => {
  const scene = v14Scene();
  scene.levels[1].background.src = "another-folder/upper.webp";
  assert.equal(findFoundryLevelViewsForImage(scene, "upper.png").length, 2);
  assert.equal(pickFoundryLevelViewForImage(scene, "upper.png"), null);
});

test("full-scene floor anchors keep ordinary and composited floors separate", () => {
  const scene = v14Scene();
  scene.levels.push({ _id: "attic", elevation: { bottom: 30 }, background: { src: "attic.webp" } });
  const plan = buildFoundryScenePlan(scene);
  const levels = splitFoundrySceneByLevel(scene).map(({ level }) => level);
  const placed = (id, level, floor) => {
    const map = plan.maps.find(({ levelIds }) => levelIds.includes(level));
    return {
      id,
      identity: {
        version: 1,
        sceneId: plan.sceneId,
        logicalMapId: map.id,
        layerId: map.primaryLayer.id,
        floor,
      },
    };
  };
  const ground = placed("left-map", "ground");
  const upper = placed("right-map", "upper", {
    levelId: "upper",
    x: -10,
    y: 0,
    width: 1010,
    height: 800,
  });
  const anchors = resolveFoundryFloorAnchors(plan, levels, [upper, ground]);
  assert.deepEqual(
    [...anchors].map(([level, anchor]) => [level, anchor.itemId]),
    [
      ["ground", "left-map"],
      ["upper", "right-map"],
    ],
  );
  assert.equal(anchors.has("attic"), false);
  const copiedGround = { ...ground, id: "ground-copy" };
  const ambiguous = resolveFoundryFloorAnchors(plan, levels, [upper, ground, copiedGround]);
  assert.equal(ambiguous.has("ground"), false);
  assert.equal(ambiguous.get("upper").itemId, "right-map");
});

test("full-scene floor anchors follow the clicked map's scene ID after re-export", () => {
  const scene = v14Scene();
  const packaged = buildFoundryScenePlan(scene);
  const exported = buildFoundryScenePlan({
    ...scene,
    _id: undefined,
    _stats: { exportSource: { uuid: "Scene.worldCopy" } },
  });
  assert.notEqual(exported.sceneId, packaged.sceneId);

  const placed = (levelId, extra = {}) => {
    const map = packaged.maps.find(({ levelIds }) => levelIds.includes(levelId));
    return {
      id: levelId,
      identity: {
        version: 1,
        sceneId: packaged.sceneId,
        logicalMapId: map.id,
        layerId: map.primaryLayer.id,
        levelId,
        ...extra,
      },
    };
  };
  const ground = placed("ground", {
    floor: { levelId: "ground", x: -10, y: 0, width: 1010, height: 800 },
  });
  const upper = placed("upper");
  const unrelatedGround = {
    ...placed("ground", { sceneId: exported.sceneId }),
    id: "other-ground",
  };
  const preferred = {
    itemId: upper.id,
    layer: exported.maps.find(({ levelIds }) => levelIds.includes("upper")).primaryLayer,
  };
  const anchors = resolveFoundryFloorAnchors(
    exported,
    scene.levels,
    [unrelatedGround, upper, ground],
    preferred,
  );
  assert.equal(anchors.get("ground")?.itemId, ground.id);
  assert.equal(anchors.get("upper")?.itemId, upper.id);

  const duplicatedGround = resolveFoundryFloorAnchors(
    exported,
    scene.levels,
    [upper, ground, { ...ground, id: "ground-copy" }],
    preferred,
  );
  assert.equal(duplicatedGround.has("ground"), false);
  assert.equal(duplicatedGround.get("upper")?.itemId, upper.id);

  const staleGround = { ...ground, identity: { ...ground.identity, layerId: "removed-tile" } };
  const staleLayer = resolveFoundryFloorAnchors(
    exported,
    scene.levels,
    [upper, staleGround],
    preferred,
  );
  assert.equal(staleLayer.has("ground"), false);
  assert.equal(staleLayer.get("upper")?.itemId, upper.id);

  assert.equal(resolveFoundryFloorAnchors(exported, scene.levels, [upper, ground]).size, 0);
  const wrongLayer = exported.maps.find(({ levelIds }) => levelIds.includes("ground")).primaryLayer;
  assert.equal(
    resolveFoundryFloorAnchors(exported, scene.levels, [upper, ground], {
      itemId: upper.id,
      layer: wrongLayer,
    }).size,
    0,
  );
});

test("titles outside stacked maps follow their tagged floor", () => {
  const scene = v14Scene();
  scene.drawings = [
    {
      x: 300,
      y: -150,
      shape: { type: "r", width: 400, height: 100 },
      interface: true,
      text: "Upper title",
      levels: ["upper"],
    },
  ];
  const plan = buildFoundryScenePlan(scene);
  assert.deepEqual(
    plan.maps.find(({ levelIds }) => levelIds.includes("ground")).drawingIndexes,
    [],
  );
  assert.deepEqual(
    plan.maps.find(({ levelIds }) => levelIds.includes("upper")).drawingIndexes,
    [0],
  );
});

test("one mapped floor excludes feature-only and roof-only levels", () => {
  const scene = v14Scene();
  scene.levels[0].background = {};
  scene.levels.push({ _id: "roof", elevation: { bottom: 20 } });
  scene.tiles = [
    {
      _id: "roof-tile",
      levels: ["roof"],
      width: 100,
      height: 100,
      overhead: true,
      img: "roof.webp",
    },
    { _id: "hidden", levels: ["upper"], width: 100, height: 100, hidden: true, img: "hidden.webp" },
    { _id: "missing", levels: ["upper"], width: 100, height: 100 },
  ];
  const mapped = splitFoundrySceneByLevel(scene);
  assert.deepEqual(
    mapped.map(({ level }) => level._id),
    ["ground"],
  );
  assert.deepEqual(
    mapped[0].scene.walls.map(({ _id }) => _id),
    ["g1", "both"],
  );
  const upper = getFoundryLevelViews(scene).find(({ level }) => level._id === "upper");
  assert.deepEqual(
    upper.scene.walls.map(({ _id }) => _id),
    ["u1", "both"],
  );
  assert.equal(upper.scene.lights.length, 1);
  assert.equal(findFoundryLevelViewsForImage(scene, "roof.png").length, 0);
});

test("a ground tile filename can identify a tile-only floor", () => {
  const scene = v14Scene();
  scene.levels[0].background = {};
  scene.tiles = [
    {
      _id: "attic",
      x: 10,
      y: 20,
      levels: ["upper"],
      width: 100,
      height: 100,
      img: "maps/attic.webp",
    },
  ];
  const view = pickFoundryLevelViewForImage(scene, "attic.png");
  assert.equal(view.level._id, "upper");
  assert.deepEqual(
    view.scene.walls.map(({ _id }) => _id),
    ["u1", "both"],
  );
});

test("a v14 initial floor's own background replaces the legacy scene image", () => {
  const scene = v14Scene();
  scene.img = "maps/ground.webp";
  scene.background = { src: "maps/stale-ground.webp" };
  const [ground] = splitFoundrySceneByLevel(scene);
  assert.deepEqual(
    getFoundrySceneMapSources(ground.scene).map(({ id }) => id),
    ["level:ground"],
  );
  assert.deepEqual(getFoundrySceneMapImagePaths(scene), ["maps/ground.webp", "maps/upper.webp"]);
  assert.deepEqual(
    buildFoundryScenePlan(scene).maps.flatMap(({ layers }) => layers.map(({ id }) => id)),
    ["level:ground", "level:upper"],
  );
  assert.deepEqual(findFoundryLevelViewsForImage(scene, "stale-ground.png"), []);
});

test("a legacy fallback stays on the initial floor and can be composited from above", () => {
  const scene = v14Scene();
  const [upper, ground] = scene.levels;
  ground.background = {};
  scene.img = "maps/legacy.webp";
  upper.visibility = { levels: ["ground"] };
  const [groundView, upperView] = splitFoundrySceneByLevel(scene);
  assert.deepEqual(getFoundrySceneMapImagePaths(groundView.scene), ["maps/legacy.webp"]);
  assert.deepEqual(getFoundrySceneMapImagePaths(upperView.scene), ["maps/upper.webp"]);
  const plan = planFoundryFloorArtwork(
    scene,
    getFoundrySceneMapSources(scene),
    upper,
    upperView.scene,
    getFoundrySceneMapSources(upperView.scene),
  );
  assert.deepEqual(
    plan.layers.map(({ source }) => source.path),
    ["maps/legacy.webp", "maps/upper.webp"],
  );
  const groundMap = buildFoundryScenePlan(scene).maps.find(({ levelIds }) =>
    levelIds.includes("ground"),
  );
  assert.equal(groundMap.primaryLayer.path, "maps/legacy.webp");
});

test("a manually paired image can anchor its floor by the saved frame", () => {
  const scene = v14Scene();
  scene.levels[0].background = {};
  const plan = buildFoundryScenePlan(scene);
  const levels = getFoundryLevelViews(scene).map(({ level }) => level);
  const floor = { levelId: "upper", x: 20, y: 40, width: 600, height: 400, rotation: 90 };
  const identity = readFoundryMapIdentity({
    version: 1,
    sceneId: plan.sceneId,
    levelId: "upper",
    logicalMapId: "level:upper",
    layerId: "level:upper",
    floor,
  });
  assert.deepEqual(identity.floor, floor);
  const anchors = resolveFoundryFloorAnchors(plan, levels, [{ id: "paired-upper", identity }]);
  assert.equal(anchors.get("upper").itemId, "paired-upper");
  assert.equal(anchors.get("upper").layer, undefined);
  assert.equal(anchors.has("ground"), false);
});
