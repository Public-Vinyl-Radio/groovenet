import assert from "node:assert/strict";
import { test } from "node:test";
import { mulberry32, pick, shuffled, sides } from "../lib/select.mjs";

test("the same seed gives the same sequence, and a different seed does not", () => {
  const a = mulberry32(1657);
  const b = mulberry32(1657);
  const first = [a(), a(), a()];
  assert.deepEqual(first, [b(), b(), b()]);
  assert.notDeepEqual(first, [mulberry32(1)(), mulberry32(1)(), mulberry32(1)()]);
  assert.ok(first.every((n) => n >= 0 && n < 1));
});

test("shuffling and picking are deterministic and lose nothing", () => {
  const items = Array.from({ length: 20 }, (_, i) => i);
  assert.deepEqual(shuffled(items, mulberry32(7)), shuffled(items, mulberry32(7)));
  assert.deepEqual(
    [...shuffled(items, mulberry32(7))].sort((x, y) => x - y),
    items,
  );
  assert.equal(items.length, 20, "the input is not changed");
  assert.equal(pick(items, 5, mulberry32(7)).length, 5);
  assert.equal(pick(items, 50, mulberry32(7)).length, 20);
});

test("vinyl sides split the tracks in half, the odd one on side A", () => {
  assert.deepEqual(sides(5), ["A1", "A2", "A3", "B1", "B2"]);
  assert.deepEqual(sides(4), ["A1", "A2", "B1", "B2"]);
  assert.deepEqual(sides(0), []);
});
