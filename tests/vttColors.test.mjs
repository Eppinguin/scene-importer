import assert from "node:assert/strict";
import test from "node:test";
import { normalizeHexColor } from "../src/vttColors.ts";

test("eight digits are aarrggbb - the alpha first, the colour last", () => {
  // "ffffbe50" is an opaque warm gold (#FFBE50), not a pale yellow.
  assert.equal(normalizeHexColor("ffffbe50"), "#FFBE50");
  assert.equal(normalizeHexColor("ffffffff"), "#FFFFFF");
  assert.equal(normalizeHexColor("80ff0000"), "#FF0000");
});

test("the colour the AutoSpired engine writes comes out right", () => {
  // The engine colours a crypt's torch amber and writes it as aarrggbb:
  // "ff" of alpha, then "d99a52".
  assert.equal(normalizeHexColor("ffd99a52"), "#D99A52");
});

test("six digits are taken as they are", () => {
  assert.equal(normalizeHexColor("ff8000"), "#FF8000");
  assert.equal(normalizeHexColor("#ff8000"), "#FF8000");
});

test("three digits are doubled up", () => {
  assert.equal(normalizeHexColor("f80"), "#FF8800");
});

test("a colour that is not hex falls back to black", () => {
  assert.equal(normalizeHexColor("lamp"), "#000000");
  assert.equal(normalizeHexColor(undefined), "#000000");
});
