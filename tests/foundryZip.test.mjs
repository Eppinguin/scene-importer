import assert from "node:assert/strict";
import test from "node:test";
import JSZip from "jszip";
import {
  extractScenesFromFoundryZip,
  getFoundrySceneMapImagePaths,
  getFoundrySceneMapSources,
} from "../src/foundryZip.ts";
import { buildFoundryScenePlan } from "../src/foundryScenePlan.ts";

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
  assert.deepEqual({ x: background.placement.x, y: background.placement.y }, { x: 800, y: 500 });
  assert.deepEqual({ x: tile.placement.x, y: tile.placement.y }, { x: 1000, y: 600 });
});

const scene = (id, name, extra = {}) => ({
  _id: id,
  name,
  width: 1000,
  height: 800,
  grid: { size: 100 },
  ...extra,
});

test("hidden ground and overhead tiles are excluded from artwork and map matching", () => {
  const ground = {
    x: 0,
    y: 0,
    width: 1000,
    height: 800,
    texture: { src: "maps/ground.webp" },
  };
  const data = scene("hidden-tiles", "Hidden Tiles", {
    walls: [],
    tiles: [
      { ...ground, _id: "ground" },
      { ...ground, _id: "hidden-ground", hidden: true, texture: { src: "maps/hidden.webp" } },
      {
        ...ground,
        _id: "hidden-roof",
        overhead: true,
        hidden: true,
        texture: { src: "maps/hidden-roof.webp" },
      },
    ],
  });

  assert.deepEqual(getFoundrySceneMapImagePaths(data), ["maps/ground.webp"]);
  assert.deepEqual(
    getFoundrySceneMapSources(data).map(({ id }) => id),
    ["ground"],
  );
  const [map] = buildFoundryScenePlan(data).maps;
  assert.equal(map.primaryLayer.id, "ground");
  assert.deepEqual(
    map.layers.map(({ id }) => id),
    ["ground"],
  );
  const hiddenOnly = { ...data, tiles: data.tiles.slice(1) };
  assert.deepEqual(getFoundrySceneMapSources(hiddenOnly), []);
  assert.deepEqual(buildFoundryScenePlan(hiddenOnly).maps, []);
});

test("fully transparent tiles are omitted from map sources and image previews", () => {
  const tile = (id, alpha, overhead = false) => ({
    _id: id,
    x: 0,
    y: 0,
    width: 1000,
    height: 800,
    hidden: false,
    texture: { src: `${id}.webp` },
    alpha,
    overhead,
  });
  const data = scene("tile-opacity", "Tile Opacity", {
    tiles: [tile("invisible", 0), tile("invisible-roof", 0, true), tile("ground", 0.5)],
  });

  assert.deepEqual(getFoundrySceneMapImagePaths(data), ["ground.webp"]);
  assert.deepEqual(
    getFoundrySceneMapSources(data).map(({ id }) => id),
    ["ground"],
  );
});

const varint = (value) => {
  const bytes = [];
  while (value >= 0x80) {
    bytes.push((value & 0x7f) | 0x80);
    value >>>= 7;
  }
  bytes.push(value);
  return bytes;
};

// Encodes WriteBatches into LevelDB's write-ahead log format, fragmenting
// records across 32 KiB blocks the way LevelDB does.
const encodeLevelDbLog = (batches) => {
  const encoder = new TextEncoder();
  const out = [];
  const pushHeader = (length, type) => out.push(0, 0, 0, 0, length & 0xff, length >> 8, type);
  for (const { sequence, ops } of batches) {
    const record = [];
    const seq = new DataView(new ArrayBuffer(12));
    seq.setBigUint64(0, BigInt(sequence), true);
    seq.setUint32(8, ops.length, true);
    record.push(...new Uint8Array(seq.buffer));
    for (const [key, value] of ops) {
      const keyBytes = encoder.encode(key);
      record.push(value === null ? 0 : 1, ...varint(keyBytes.length), ...keyBytes);
      if (value !== null) {
        const valueBytes = encoder.encode(JSON.stringify(value));
        record.push(...varint(valueBytes.length), ...valueBytes);
      }
    }

    let offset = 0;
    let first = true;
    do {
      const blockRemaining = 32768 - (out.length % 32768);
      if (blockRemaining < 7) {
        out.push(...Array.from({ length: blockRemaining }, () => 0));
        continue;
      }
      const length = Math.min(blockRemaining - 7, record.length - offset);
      const last = offset + length === record.length;
      pushHeader(length, first && last ? 1 : first ? 2 : last ? 4 : 3);
      out.push(...record.slice(offset, offset + length));
      offset += length;
      first = false;
    } while (offset < record.length);
  }
  return new Uint8Array(out);
};

test("reads scenes from an uncompacted LevelDB pack (.log only)", async () => {
  const zip = new JSZip();
  zip.file("module.json", JSON.stringify({ packs: [{ type: "Scene", path: "packs/maps" }] }));
  const bigNotes = "x".repeat(70000);
  zip.file(
    "packs/maps/000003.log",
    encodeLevelDbLog([
      {
        sequence: 1,
        ops: [
          ["!scenes!a", scene("a", "Old Name")],
          ["!scenes!b", scene("b", "Removed")],
          ["!folders!f", { _id: "f", name: "Dungeons", type: "Scene" }],
        ],
      },
      { sequence: 4, ops: [["!scenes!c", scene("c", "Huge", { notes: bigNotes })]] },
      {
        sequence: 5,
        ops: [
          ["!scenes!a", scene("a", "Cave")],
          ["!scenes!b", null],
          ["!scenes.walls!a.w1", { _id: "w1", c: [0, 0, 100, 0] }],
        ],
      },
    ]),
  );

  const { scenes, folders } = await extractScenesFromFoundryZip(zip, "test.zip");
  const byName = Object.fromEntries(scenes.map((s) => [s.name, s.data]));
  assert.deepEqual(Object.keys(byName).sort(), ["Cave", "Huge"]);
  assert.equal(byName.Huge.notes.length, 70000);
  assert.deepEqual(byName.Cave.walls, [{ _id: "w1", c: [0, 0, 100, 0] }]);
  assert.deepEqual(
    folders.map((f) => f.name),
    ["Dungeons"],
  );
});

test("reads world exports without declared packs", async () => {
  const zip = new JSZip();
  zip.file("my-world/world.json", JSON.stringify({ id: "my-world", title: "My World" }));
  zip.file(
    "my-world/data/scenes/000005.log",
    encodeLevelDbLog([{ sequence: 1, ops: [["!scenes!a", scene("a", "Town")]] }]),
  );
  const { scenes } = await extractScenesFromFoundryZip(zip, "world.zip");
  assert.deepEqual(
    scenes.map((s) => s.name),
    ["Town"],
  );
});

test("live world scenes take priority over compendium copies with the same id", async () => {
  const worldScene = scene("reused", "Edited in the world", { walls: [{ c: [10, 20, 30, 40] }] });
  for (const worldFormat of ["LevelDB", "NeDB"]) {
    const zip = new JSZip();
    zip.file(
      "my-world/world.json",
      JSON.stringify({ packs: [{ type: "Scene", path: "packs/maps" }] }),
    );
    zip.file(
      "my-world/packs/maps/000001.log",
      encodeLevelDbLog([
        {
          sequence: 10,
          ops: [
            ["!scenes!reused", scene("reused", "Compendium copy")],
            ["!scenes!other", scene("other", "Compendium only")],
          ],
        },
      ]),
    );
    if (worldFormat === "LevelDB") {
      zip.file(
        "my-world/data/scenes/000001.log",
        encodeLevelDbLog([{ sequence: 1, ops: [["!scenes!reused", worldScene]] }]),
      );
    } else {
      zip.file("my-world/data/scenes.db", JSON.stringify(worldScene));
    }
    const { scenes } = await extractScenesFromFoundryZip(zip, "world.zip");
    assert.deepEqual(
      scenes.map(({ name }) => name),
      ["Edited in the world", "Compendium only"],
      worldFormat,
    );
    assert.deepEqual(scenes[0].data.walls, worldScene.walls);
  }
});

test("v9 manifests with `entity` packs and NeDB updates and deletions", async () => {
  const zip = new JSZip();
  zip.file(
    "system.json",
    JSON.stringify({ packs: [{ entity: "Scene", path: "./packs/scenes.db" }] }),
  );
  zip.file(
    "packs/scenes.db",
    [scene("a", "Draft"), scene("b", "Gone"), scene("a", "Final"), { _id: "b", $$deleted: true }]
      .map((doc) => JSON.stringify(doc))
      .join("\n"),
  );
  const { scenes } = await extractScenesFromFoundryZip(zip, "system.zip");
  assert.deepEqual(
    scenes.map((s) => s.name),
    ["Final"],
  );
});

test("pretty-printed foundryvtt-cli source JSON", async () => {
  const zip = new JSZip();
  zip.file(
    "packs/_source/maps/_Folder.json",
    JSON.stringify({ _id: "f", _key: "!folders!f", name: "Caves", type: "Scene" }, null, 2),
  );
  zip.file(
    "packs/_source/maps/Cave_a.json",
    JSON.stringify({ ...scene("a", "Cave", { folder: "f" }), _key: "!scenes!a" }, null, 2),
  );
  const { scenes, folders } = await extractScenesFromFoundryZip(zip, "repo.zip");
  assert.deepEqual(
    scenes.map((s) => s.name),
    ["Cave"],
  );
  assert.deepEqual(
    folders.map((f) => f.name),
    ["Caves"],
  );
});

test("v14 scene levels stored as embedded LevelDB documents are hydrated", async () => {
  const zip = new JSZip();
  zip.file("module.json", JSON.stringify({ packs: [{ type: "Scene", path: "packs/maps" }] }));
  zip.file(
    "packs/maps/000003.log",
    encodeLevelDbLog([
      {
        sequence: 1,
        ops: [
          ["!scenes!t", scene("t", "Tower", { levels: ["g", "u"] })],
          [
            "!scenes.levels!t.g",
            { _id: "g", name: "Ground", background: { src: "maps/ground.webp" } },
          ],
          [
            "!scenes.levels!t.u",
            {
              _id: "u",
              elevation: { bottom: 10 },
              background: { src: "maps/upper.webp" },
              visibility: { levels: ["g"] },
            },
          ],
        ],
      },
    ]),
  );
  const { scenes } = await extractScenesFromFoundryZip(zip, "test.zip");
  assert.deepEqual(getFoundrySceneMapImagePaths(scenes[0].data), [
    "maps/ground.webp",
    "maps/upper.webp",
  ]);
  assert.deepEqual(scenes[0].data.levels.find((level) => level._id === "u").visibility, {
    levels: ["g"],
  });
});

test("Adventure folders group the adventure's scenes", async () => {
  const adventure = {
    _id: "adv",
    name: "Lost Mine",
    scenes: [scene("a", "Cave", { folder: "f" })],
    folders: [{ _id: "f", name: "Chapter 1", type: "Scene" }],
  };
  const jsonZip = new JSZip();
  jsonZip.file(
    "module.json",
    JSON.stringify({ packs: [{ type: "Adventure", path: "packs/adv.db" }] }),
  );
  jsonZip.file("packs/adv.db", JSON.stringify(adventure));
  const ldbZip = new JSZip();
  ldbZip.file("module.json", JSON.stringify({ packs: [{ type: "Adventure", path: "packs/adv" }] }));
  ldbZip.file(
    "packs/adv/000003.log",
    encodeLevelDbLog([{ sequence: 1, ops: [["!adventures!adv", adventure]] }]),
  );
  for (const zip of [jsonZip, ldbZip]) {
    const { scenes, folders } = await extractScenesFromFoundryZip(zip, "adventure.zip");
    assert.deepEqual(
      scenes.map((s) => s.name),
      ["Cave"],
    );
    assert.deepEqual(
      folders.map((f) => f.name),
      ["Chapter 1"],
    );
  }
});

test("YAML source files from foundryvtt-cli", async () => {
  const zip = new JSZip();
  zip.file("src/packs/maps/_Folder.yml", "_id: f\n_key: '!folders!f'\nname: Caves\ntype: Scene\n");
  zip.file(
    "src/packs/maps/Cave_a.yml",
    [
      "_id: a",
      "_key: '!scenes!a'",
      "name: Cave",
      "folder: f",
      "width: 1000",
      "height: 800",
      "grid:",
      "  size: 100",
      "walls:",
      "  - _id: w1",
      "    c: [0, 0, 100, 0]",
    ].join("\n"),
  );
  zip.file(".github/workflows/release.yml", "on: push\njobs: {}\n");
  const { scenes, folders } = await extractScenesFromFoundryZip(zip, "repo.zip");
  assert.deepEqual(
    scenes.map((s) => [s.name, s.data.walls.length]),
    [["Cave", 1]],
  );
  assert.deepEqual(
    folders.map((f) => f.name),
    ["Caves"],
  );
});

test("mixed archives import YAML alongside packed scenes without reviving deleted records", async () => {
  const zip = new JSZip();
  zip.file(
    "module/module.json",
    JSON.stringify({
      packs: [
        { type: "Scene", path: "packs/maps" },
        { type: "Adventure", path: "packs/adventure.yaml" },
        { entity: "Scene", path: "packs/legacy.db" },
      ],
    }),
  );
  zip.file(
    "module/packs/maps/000001.log",
    encodeLevelDbLog([
      {
        sequence: 1,
        ops: [
          ["!scenes!a", scene("a", "Packed")],
          ["!scenes!deleted", scene("deleted", "Old")],
        ],
      },
      { sequence: 3, ops: [["!scenes!deleted", null]] },
    ]),
  );
  zip.file(
    "module/packs/legacy.db",
    [
      JSON.stringify(scene("legacy", "Legacy")),
      JSON.stringify({ _id: "deleted-legacy", $$deleted: true }),
    ].join("\n"),
  );
  zip.file(
    "module/packs/adventure.yaml",
    [
      "scenes:",
      "  - _id: b",
      "    name: YAML Adventure",
      "    width: 600",
      "    height: 400",
      "    grid: 100",
    ].join("\n"),
  );
  zip.file(
    "module/packs/_source/maps/latest.json",
    JSON.stringify([scene("a", "Stale"), scene("deleted", "Deleted")]),
  );
  zip.file(
    "module/src/packs/legacy/deleted.json",
    JSON.stringify(scene("deleted-legacy", "Deleted Legacy")),
  );
  zip.file("module/packs/_source/other/live.json", JSON.stringify(scene("c", "Source only")));
  const { scenes } = await extractScenesFromFoundryZip(zip, "mixed.zip");
  assert.deepEqual(
    scenes.map(({ name }) => name),
    ["Packed", "Legacy", "YAML Adventure", "Source only"],
  );
});

test("a packed Adventure tombstone suppresses its stale source document", async () => {
  const zip = new JSZip();
  zip.file(
    "packs/adventure/000001.log",
    encodeLevelDbLog([{ sequence: 1, ops: [["!adventures!old", null]] }]),
  );
  zip.file(
    "src/packs/adventure/old.json",
    JSON.stringify({
      _id: "old",
      scenes: [scene("a", "Deleted Adventure Scene")],
    }),
  );
  const { scenes } = await extractScenesFromFoundryZip(zip, "mixed.zip");
  assert.deepEqual(scenes, []);
});

test("an undeclared NeDB pack suppresses deleted Adventures in its own source files", async () => {
  const zip = new JSZip();
  zip.file("packs/adventures.db", JSON.stringify({ _id: "gone", $$deleted: true }));
  const adventure = (name) => ({ _id: "gone", scenes: [scene("inside", name)] });
  zip.file("packs/_source/adventures/gone.json", JSON.stringify(adventure("Deleted Adventure")));
  zip.file("packs/_source/other/live.json", JSON.stringify(adventure("Live Adventure")));

  const { scenes } = await extractScenesFromFoundryZip(zip, "mixed.zip");
  assert.deepEqual(
    scenes.map(({ name }) => name),
    ["Live Adventure"],
  );
});

test("pack tombstones leave reused scene and Adventure ids live in a different pack", async () => {
  const zip = new JSZip();
  zip.file(
    "packs/old/000001.log",
    encodeLevelDbLog([
      {
        sequence: 1,
        ops: [
          ["!scenes!same-scene", null],
          ["!adventures!same-adventure", null],
        ],
      },
    ]),
  );
  const adventure = (name) => ({ _id: "same-adventure", scenes: [scene("inside", name)] });
  zip.file("packs/_source/old/01-scene.json", JSON.stringify(scene("same-scene", "Stale Scene")));
  zip.file("packs/_source/old/02-adventure.json", JSON.stringify(adventure("Stale Adventure")));
  zip.file("src/packs/current/01-scene.json", JSON.stringify(scene("same-scene", "Current Scene")));
  zip.file("src/packs/current/02-adventure.json", JSON.stringify(adventure("Current Adventure")));

  const { scenes } = await extractScenesFromFoundryZip(zip, "mixed.zip");
  assert.deepEqual(
    scenes.map(({ name }) => name),
    ["Current Scene", "Current Adventure"],
  );
});
