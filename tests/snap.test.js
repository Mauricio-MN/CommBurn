import assert from "node:assert/strict";
import { test } from "node:test";
import { snapMove } from "../src/ui/snap.js";

const box = (left, top, width, height) => ({ left, top, right: left + width, bottom: top + height });

test("snaps a moving box onto the nearest grid line within the threshold", () => {
  const moved = snapMove(box(10, 10, 20, 20), { x: 1.5, y: -0.5 }, [], { gridMm: 10, thresholdMm: 2 });
  assert.deepEqual(moved, { x: 0, y: 0 });
});

test("aligns edges and centres with another object before the grid", () => {
  const other = box(50, 0, 30, 30);
  const moved = snapMove(box(10, 40, 20, 20), { x: 19, y: 0 }, [other], { gridMm: 0, thresholdMm: 2 });
  assert.equal(moved.x, 20);
});

test("leaves the movement untouched when nothing is within the threshold", () => {
  const moved = snapMove(box(13.3, 13.3, 5, 5), { x: 0, y: 0 }, [box(100, 100, 5, 5)], { gridMm: 10, thresholdMm: 1 });
  assert.deepEqual(moved, { x: 0, y: 0 });
});

test("with no grid and no neighbours the delta is returned as requested", () => {
  assert.deepEqual(snapMove(box(0, 0, 10, 10), { x: 3.7, y: -2.2 }, []), { x: 3.7, y: -2.2 });
});
