import assert from "node:assert/strict";
import test from "node:test";
import { createDocument } from "../src/core/document.js";
import { createMachinePlanning } from "../src/ui/machine-planning.js";

// Characterization of job planning extracted from app.js: S max resolution,
// placement settings, raster preparation guards and G-code export.

function setup(overrides = {}) {
  const elements = new Map();
  const byId = (id) => {
    if (!elements.has(id)) elements.set(id, { id, value: "" });
    return elements.get(id);
  };
  const documentModel = createDocument({
    widthMm: 100,
    heightMm: 80,
    elements: [{ id: "r", type: "rect", xMm: 30, yMm: 20, widthMm: 10, heightMm: 6 }]
  });
  const state = { currentRasters: {}, ...overrides };
  const downloads = [];
  const notices = [];
  const ctx = {
    byId,
    SIMULATOR_MAX_SPINDLE_SPEED: 1000,
    numberFrom: (input, label) => { throw new Error(`${label}: ${input.value}`); },
    readDocument: () => documentModel,
    controllerJobSettings: () => ({ laserPowerMode: "M3" }),
    downloadFile: (...args) => downloads.push(args),
    showNotice: (message) => notices.push(message)
  };
  Object.defineProperty(ctx, "currentRasters", {
    get() { return state.currentRasters; },
    set(value) { state.currentRasters = value; }
  });
  byId("machine-smax").value = "800";
  byId("image-mode").value = "grayscale";
  byId("start-mode").value = "absolute";
  byId("start-anchor").value = "center";
  byId("work-system").value = "";
  return { module: createMachinePlanning(ctx), state, byId, downloads, notices, documentModel };
}

test("machineMaxSpindleSpeed prefers the input, then the simulator default", () => {
  const { module, byId } = setup();
  assert.equal(module.machineMaxSpindleSpeed(), 800);
  byId("machine-smax").value = "";
  assert.equal(module.machineMaxSpindleSpeed(true), 1000);
  assert.throws(() => module.machineMaxSpindleSpeed(), /Velocidade máxima S/);
});

test("readJobPlacement carries rasters and only a chosen work system", () => {
  const { module, byId, state } = setup();
  state.currentRasters = { img: { widthPx: 1 } };
  const placement = module.readJobPlacement();
  assert.equal(placement.rasters, state.currentRasters);
  assert.equal(placement.imageMode, "grayscale");
  assert.equal("workCoordinateSystem" in placement, false);
  byId("work-system").value = "G55";
  assert.equal(module.readJobPlacement().workCoordinateSystem, "G55");
});

test("prepareRasters skips non-images and disabled layers, resets the cache", async () => {
  const { module, state, documentModel } = setup();
  state.currentRasters = { stale: true };
  const rasters = await module.prepareRasters(documentModel);
  assert.deepEqual(rasters, {});
  assert.equal(state.currentRasters, rasters);
});

test("createMachinePlan plans with the resolved S max and placement", () => {
  const { module } = setup();
  const plan = module.createMachinePlan();
  assert.match(plan.gcode, /^G21/m);
  assert.match(plan.gcode, /M5/);
});

test("exportGcode downloads the plan and warns about origin and limits", async () => {
  const { module, downloads, notices } = setup();
  await module.exportGcode();
  assert.equal(downloads.length, 1);
  assert.equal(downloads[0][1], "commburn-trabalho.gcode");
  assert.match(downloads[0][0], /^G21/m);
  assert.match(notices[0], /Confira a origem e os limites/);
});
