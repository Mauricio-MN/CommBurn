import test from "node:test";
import assert from "node:assert/strict";
import { workspaceIntervals } from "../src/ui/grid-intervals.js";

test("the grid step follows the zoom level so the magnet can match it", () => {
  assert.equal(workspaceIntervals(2.159).gridStepMm, 20);
  assert.equal(workspaceIntervals(5.294).gridStepMm, 10);
  assert.equal(workspaceIntervals(12.95).gridStepMm, 5);
});
