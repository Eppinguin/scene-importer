import assert from "node:assert/strict";
import test from "node:test";
import JSZip from "jszip";
import { extractScenesFromFoundryZip, getFoundrySceneMapSources } from "../src/foundryZip.ts";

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
        out.push(...new Array(blockRemaining).fill(0));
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
