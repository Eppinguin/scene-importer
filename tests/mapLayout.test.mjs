import assert from "node:assert/strict";
import test from "node:test";
import { groupIndexesByKey, layoutMapGroups } from "../src/mapLayout.ts";

const GRID = 150;

const overlaps = (a, b) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

test("maps from different scenes with the same placement do not overlap", () => {
  const entries = [
    { groupKey: "scene-a", width: 3000, height: 2000, placement: { x: 0, y: 0 } },
    { groupKey: "scene-b", width: 3000, height: 2000, placement: { x: 0, y: 0 } },
    { groupKey: "scene-c", width: 1500, height: 1500, placement: { x: 0, y: 0 } },
  ];
  const positions = layoutMapGroups(entries, "GRID", GRID, GRID, true);
  const boxes = entries.map((entry, index) => ({
    ...positions[index],
    width: entry.width,
    height: entry.height,
  }));

  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      assert.equal(overlaps(boxes[i], boxes[j]), false, `maps ${i} and ${j} overlap`);
    }
  }
});

test("maps of one scene keep their relative Foundry offsets", () => {
  const entries = [
    { groupKey: "scene-a", width: 3000, height: 2000, placement: { x: 600, y: 450 } },
    { groupKey: "scene-a", width: 900, height: 600, placement: { x: 1500, y: 750 } },
    { groupKey: "scene-b", width: 1200, height: 1200, placement: { x: 600, y: 450 } },
  ];
  const positions = layoutMapGroups(entries, "ROW", GRID, GRID, true);

  assert.deepEqual(positions[0], { x: 0, y: 0 });
  assert.deepEqual(
    { x: positions[1].x - positions[0].x, y: positions[1].y - positions[0].y },
    { x: 900, y: 300 },
  );
  assert.ok(positions[2].x >= 3000 + GRID, "second scene starts after the first");
});

test("row layout packs the rotated bounds and preserves the original feature origin", () => {
  const entries = [
    { groupKey: "lower", width: 100, height: 600, rotation: 90, placement: { x: 0, y: 0 } },
    { groupKey: "upper", width: 100, height: 600, placement: { x: 0, y: 0 } },
  ];
  const [lower, upper] = layoutMapGroups(entries, "ROW", 100, 100, false);

  // The unrotated origin is 250 px in from the left edge of the rotated floor.
  assert.deepEqual(lower, { x: 250, y: -250 });
  assert.deepEqual(upper, { x: 700, y: 0 });
});

test("the first map of a scene stays on the grid when a tile sticks out", () => {
  const entries = [
    { groupKey: "scene-a", width: 3000, height: 3000, placement: { x: 600, y: 600 } },
    { groupKey: "scene-a", width: 300, height: 300, placement: { x: 520, y: 600 } },
  ];
  const positions = layoutMapGroups(entries, "GRID", GRID, GRID, true);

  assert.equal(positions[0].x % GRID, 0);
  assert.equal(positions[0].y % GRID, 0);
  assert.equal(positions[0].x - positions[1].x, 80);
});

test("maps without placement are laid out individually", () => {
  const entries = [
    { width: 1000, height: 1000 },
    { width: 1000, height: 1000 },
  ];
  const positions = layoutMapGroups(entries, "ROW", 0, GRID, true);
  assert.deepEqual(positions, [
    { x: 0, y: 0 },
    { x: 1050, y: 0 },
  ]);
});

test("STACK keeps every scene at the origin with its own layer offsets", () => {
  const entries = [
    { groupKey: "scene-a", width: 3000, height: 2000, placement: { x: 750, y: 600 } },
    { groupKey: "scene-a", width: 600, height: 600, placement: { x: 1350, y: 900 } },
    { groupKey: "scene-b", width: 1500, height: 1500, placement: { x: 300, y: 300 } },
  ];
  const positions = layoutMapGroups(entries, "STACK", GRID, GRID, true);

  assert.deepEqual(positions[0], { x: 0, y: 0 });
  assert.deepEqual(positions[1], { x: 600, y: 300 });
  assert.deepEqual(positions[2], { x: 0, y: 0 });
});

test("groupIndexesByKey splits maps into one group per source scene", () => {
  assert.deepEqual(groupIndexesByKey(["scene-a", "scene-b", "scene-a", undefined, "scene-b"]), [
    [0, 2],
    [1, 4],
    [3],
  ]);
});
