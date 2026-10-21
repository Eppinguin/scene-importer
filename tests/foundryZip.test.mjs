import assert from "node:assert/strict";
import test from "node:test";
import { getFoundrySceneMapSources } from "../src/foundryZip.ts";

test("background placement includes scene padding, like tiles and walls", () => {
  const [background, tile] = getFoundrySceneMapSources({
    width: 3000,
    height: 2000,
    padding: 0.25,
    grid: { size: 100 },
    background: { src: "maps/cave.webp", offsetX: 0, offsetY: 0 },
    tiles: [
      {
        _id: "t1",
        x: 1000,
        y: 600,
        width: 300,
        height: 300,
        texture: { src: "maps/door.webp" },
      },
    ],
  });

  assert.equal(background.kind, "background");
  assert.deepEqual(
    { x: background.placement.x, y: background.placement.y },
    { x: 800, y: 500 },
  );
  assert.deepEqual(
    { x: tile.placement.x, y: tile.placement.y },
    { x: 1000, y: 600 },
  );
});
