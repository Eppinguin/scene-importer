import assert from "node:assert/strict";
import test from "node:test";
import {
  buildFoundryScenePlan,
  getFoundryBackgroundShift,
  getFoundryOwlbearGridType,
  resolveFoundryMapFootprint,
  resolveFoundrySceneId,
  selectFoundryLogicalMapFeatures,
} from "../src/foundryScenePlan.ts";

const tile = (id, x, y, width, height, path, extra = {}) => ({
  _id: id,
  x,
  y,
  width,
  height,
  texture: { src: path },
  ...extra,
});

const wall = (x1, y1, x2, y2, door = 0) => ({
  c: [x1, y1, x2, y2],
  door,
  ds: 0,
});

const scene = (overrides = {}) => ({
  _id: "test-scene",
  name: "Test Scene",
  width: 5000,
  height: 1000,
  padding: 0,
  grid: { size: 100, distance: 5, units: "ft" },
  walls: [],
  lights: [],
  drawings: [],
  tiles: [],
  ...overrides,
});

test("groups contained overlays and assigns each map's features spatially", () => {
  const tiles = [];
  const walls = [];
  for (let index = 0; index < 5; index++) {
    const x = index * 1000;
    tiles.push(tile(`base-${index}`, x, 0, 1000, 1000, `base-${index}.webp`));
    tiles.push(tile(`overlay-${index}`, x + 300, 300, 300, 300, `overlay-${index}.webp`));
    walls.push(wall(x + 100, 100, x + 900, 100));
  }
  tiles.push(tile("decoration", 5600, 0, 100, 100, "sign.webp"));

  const plan = buildFoundryScenePlan(scene({ width: 6000, tiles, walls }));

  assert.equal(plan.maps.length, 5);
  assert.deepEqual(
    plan.maps.map((map) => map.layers.length),
    [2, 2, 2, 2, 2],
  );
  assert.deepEqual(
    plan.maps.map((map) => map.wallIndexes.length),
    [1, 1, 1, 1, 1],
  );
  assert.deepEqual(
    plan.ignoredLayers.map((layer) => layer.id),
    ["decoration"],
  );
  assert.deepEqual(plan.ambiguousWallIndexes, []);
  assert.deepEqual(plan.unassignedWallIndexes, []);

  const selected = selectFoundryLogicalMapFeatures(
    scene({ width: 6000, tiles, walls }),
    plan.maps[3],
    "selected-map",
  );
  assert.deepEqual(selected.walls, [walls[3]]);
});

test("treats full-size image stacks as one composition and chooses the top layer", () => {
  const plan = buildFoundryScenePlan(
    scene({
      width: 1000,
      tiles: [
        tile("floor-one", 0, 0, 1000, 1000, "floor-one.webp", { z: 1 }),
        tile("floor-two", 0, 0, 1000, 1000, "floor-two.webp", { z: 2 }),
      ],
      walls: [wall(100, 100, 900, 100)],
    }),
  );

  assert.equal(plan.maps.length, 1);
  assert.equal(plan.maps[0].layers.length, 2);
  assert.equal(plan.maps[0].primaryLayer.id, "floor-two");
});

test("keeps a small feature-bearing map while ignoring a decorative outlier", () => {
  const cellarWalls = [wall(1210, 20, 1290, 20)];
  const plan = buildFoundryScenePlan(
    scene({
      width: 1600,
      tiles: [
        tile("main", 0, 0, 1000, 1000, "main.webp"),
        tile("cellar", 1200, 0, 100, 100, "cellar.webp"),
        tile("sign", 1500, 0, 100, 100, "sign.webp"),
      ],
      walls: [wall(100, 100, 900, 100), ...cellarWalls],
    }),
  );

  assert.deepEqual(
    plan.maps.map((map) => map.primaryLayer.id),
    ["main", "cellar"],
  );
  assert.deepEqual(
    plan.maps.map((map) => map.wallIndexes.length),
    [1, 1],
  );
  assert.deepEqual(
    plan.ignoredLayers.map((layer) => layer.id),
    ["sign"],
  );
});

test("reports genuinely overlapping map ownership as ambiguous", () => {
  const plan = buildFoundryScenePlan(
    scene({
      width: 1800,
      tiles: [
        tile("left", 0, 0, 1000, 1000, "left.webp"),
        tile("right", 800, 0, 1000, 1000, "right.webp"),
      ],
      walls: [wall(850, 100, 950, 100)],
    }),
  );

  assert.equal(plan.maps.length, 2);
  assert.deepEqual(plan.ambiguousWallIndexes, [0]);
  assert.deepEqual(
    plan.maps.map((map) => map.wallIndexes.length),
    [0, 0],
  );
  assert.deepEqual(
    plan.maps.map((map) => map.ambiguousWallIndexes),
    [[0], [0]],
  );
});

test("assigns a shared-edge feature deterministically to the right-hand map", () => {
  const plan = buildFoundryScenePlan(
    scene({
      width: 2000,
      tiles: [
        tile("left", 0, 0, 1000, 1000, "left.webp"),
        tile("right", 1000, 0, 1000, 1000, "right.webp"),
      ],
      walls: [wall(1000, 100, 1000, 900)],
    }),
  );

  assert.deepEqual(plan.ambiguousWallIndexes, []);
  assert.deepEqual(
    plan.maps.map((map) => map.wallIndexes.length),
    [0, 1],
  );
});

test("uses rotated image footprints when classifying features", () => {
  const plan = buildFoundryScenePlan(
    scene({
      width: 600,
      height: 500,
      tiles: [
        tile("rotated", 100, 100, 400, 200, "rotated.webp", {
          rotation: 90,
        }),
      ],
      // This point is outside the unrotated rectangle but inside its rotated footprint.
      walls: [wall(290, 20, 310, 20)],
    }),
  );

  assert.deepEqual(plan.maps[0].wallIndexes, [0]);
});

test("exported scene JSON without _id keeps the original scene id", () => {
  const original = buildFoundryScenePlan(
    scene({
      _id: "5iGePveSkd0OYUrb",
      tiles: [tile("ground", 0, 0, 1000, 1000, "maps/ground.webp")],
    }),
  );
  const exported = buildFoundryScenePlan(
    scene({
      _id: undefined,
      _stats: {
        compendiumSource: "Compendium.some-module.some-pack.Scene.5iGePveSkd0OYUrb",
        exportSource: { uuid: "Scene.worldCopyId00000" },
      },
      tiles: [tile("ground", 0, 0, 1000, 1000, "maps/ground.webp")],
    }),
  );
  assert.equal(exported.sceneId, "5iGePveSkd0OYUrb");
  assert.equal(exported.maps[0].id, original.maps[0].id);

  const worldOnly = buildFoundryScenePlan(
    scene({
      _id: undefined,
      _stats: { exportSource: { uuid: "Scene.worldCopyId00000" } },
      tiles: [tile("ground", 0, 0, 1000, 1000, "maps/ground.webp")],
    }),
  );
  assert.equal(worldOnly.sceneId, "worldCopyId00000");
});

test("interface text above a map is imported, not only used as its label", () => {
  const titled = scene({
    tiles: [
      tile("left", 0, 0, 1000, 1000, "maps/left.webp"),
      tile("right", 2000, 0, 1000, 1000, "maps/right.webp"),
    ],
    walls: [wall(100, 100, 900, 100), wall(2100, 100, 2900, 100)],
    drawings: [
      {
        x: 300,
        y: -150,
        shape: { type: "r", width: 400, height: 100 },
        text: "West Wing",
        interface: true,
      },
      {
        x: 2300,
        y: -150,
        shape: { type: "r", width: 400, height: 100 },
        text: "East Wing",
        interface: true,
      },
    ],
  });
  const plan = buildFoundryScenePlan(titled);
  assert.deepEqual(
    plan.maps.map((map) => map.label),
    ["West Wing", "East Wing"],
  );
  assert.deepEqual(plan.unassignedDrawingIndexes, []);

  const west = selectFoundryLogicalMapFeatures(titled, plan.maps[0], "selected-map");
  assert.deepEqual(
    west.drawings.map((drawing) => drawing.text),
    ["West Wing"],
  );
  const full = selectFoundryLogicalMapFeatures(titled, plan.maps[0], "full-scene");
  assert.equal(full.drawings.length, 2);
});

test("a scene without an id or name still gets a scene id", () => {
  const { _id: _sceneId, name: _name, ...nameless } = scene();
  assert.equal(resolveFoundrySceneId(nameless), "scene");
});

test("a zero legacy shift falls back to the background offset", () => {
  const shifted = scene({ shiftX: 0, shiftY: 0, background: { offsetX: 40, offsetY: -20 } });
  assert.deepEqual(getFoundryBackgroundShift(shifted), { x: 40, y: -20 });
  assert.deepEqual(getFoundryBackgroundShift(scene({ shiftX: 15, background: { offsetX: 40 } })), {
    x: 15,
    y: 0,
  });
});

test("a map footprint follows its tile placement", () => {
  const footprint = resolveFoundryMapFootprint(scene(), {
    x: 300,
    y: 200,
    targetWidth: 800,
    targetHeight: 600,
    rotation: 90,
  });
  assert.deepEqual(
    [footprint.x, footprint.y, footprint.width, footprint.height, footprint.rotation],
    [300, 200, 800, 600, 90],
  );
});

test("without a placement the footprint is the padded, shifted background", () => {
  const padded = scene({ padding: 0.25, background: { offsetX: 50, rotation: 30 } });
  const footprint = resolveFoundryMapFootprint(padded);
  assert.deepEqual(
    [footprint.x, footprint.y, footprint.width, footprint.height, footprint.rotation],
    [1350, 300, 5000, 1000, 30],
  );
});

test("scene and floor background anchors preserve the rendered size and mirroring", () => {
  const legacy = scene({
    width: 1000,
    height: 800,
    tiles: [],
    background: { src: "legacy.webp", scaleX: -0.5, scaleY: 2, rotation: 30 },
  });
  const leveled = {
    ...legacy,
    img: undefined,
    background: undefined,
    levels: [
      { _id: "floor", background: { src: "floor.webp" }, textures: { scaleX: 2, scaleY: -0.5 } },
    ],
  };
  const [legacyMap] = buildFoundryScenePlan(legacy).maps;
  const [floorMap] = buildFoundryScenePlan(leveled).maps;
  const { width, height, rotation, mirrorX, mirrorY } = legacyMap.primaryLayer.footprint;
  assert.deepEqual(
    { width, height, rotation, mirrorX, mirrorY },
    { width: 500, height: 1600, rotation: 30, mirrorX: true, mirrorY: false },
  );
  const {
    width: floorWidth,
    height: floorHeight,
    mirrorX: floorMirrorX,
    mirrorY: floorMirrorY,
  } = floorMap.primaryLayer.footprint;
  assert.deepEqual([floorWidth, floorHeight, floorMirrorX, floorMirrorY], [2000, 400, false, true]);
});

test("Foundry hex grids map to Owlbear hex orientations", () => {
  const withGrid = (grid, extra = {}) => ({ width: 1, height: 1, grid, ...extra });
  assert.equal(getFoundryOwlbearGridType(withGrid({ size: 100, type: 1 })), "SQUARE");
  assert.equal(getFoundryOwlbearGridType(withGrid({ size: 100, type: 0 })), "SQUARE");
  // Rows of pointy-top hexes, then columns of flat-top hexes.
  assert.equal(getFoundryOwlbearGridType(withGrid({ size: 100, type: 3 })), "HEX_VERTICAL");
  assert.equal(getFoundryOwlbearGridType(withGrid({ size: 100, type: 4 })), "HEX_HORIZONTAL");
  // Foundry v9 kept the type next to a numeric grid size.
  assert.equal(getFoundryOwlbearGridType(withGrid(100, { gridType: 2 })), "HEX_VERTICAL");
});
