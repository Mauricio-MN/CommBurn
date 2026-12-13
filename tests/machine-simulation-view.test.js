import assert from "node:assert/strict";
import test from "node:test";
import { createDocument } from "../src/core/document.js";
import { createMachineSimulationView } from "../src/ui/machine-simulation-view.js";

function setup() {
  const elements = new Map();
  const byId = (id) => {
    if (!elements.has(id)) {
      elements.set(id, {
        id,
        value: "",
        max: "",
        hidden: false,
        open: false,
        textContent: "",
        style: {},
        width: 0,
        height: 0,
        setAttribute() {},
        toggleAttribute() {},
        replaceChildren() {},
        append() {},
        showModal() { this.open = true; },
        addEventListener() {},
        getBoundingClientRect: () => ({ width: 0, height: 0 }),
        getContext: () => null
      });
    }
    return elements.get(id);
  };
  globalThis.document = { createElementNS: () => ({ setAttribute() {}, append() {} }) };
  globalThis.window = { devicePixelRatio: 1 };
  const state = {
    machineSimulationPlan: { paths: [], gcode: "" },
    machineSimulationDocument: createDocument({ widthMm: 180, heightMm: 120 }),
    machineSimulationPlayback: [],
    machineSimulationCompletedLines: 25,
    machineSimulationCanvasSize: null,
    machineSimulationLive: false,
    machineSimulationSimulated: true,
    machineSimulationFollowing: true,
    machineSimulationState: "running",
    machineSimulationTotal: 100,
    machineSimulationLiveLines: 25,
    machineSimulationTrack: [],
    machineSimulationCursor: 0,
    machineSimulationMatchedLine: 0,
    machineBusy: false,
    presentationActive: false,
    controllerMotionSettings: null
  };
  const ctx = {
    byId,
    i18n: { t: (key, values) => values ? `${key}:${JSON.stringify(values)}` : key },
    SIMULATOR_MAX_SPINDLE_SPEED: 1000,
    readDocument: () => state.machineSimulationDocument,
    prepareRasters: async () => ({}),
    createMachinePlan: () => ({ paths: [], gcode: "", stats: {} }),
    showNotice() {},
    formatError: (error) => String(error?.message ?? error),
    FieldValidationError: class FieldValidationError extends RangeError {}
  };
  for (const name of Object.keys(state)) {
    Object.defineProperty(ctx, name, {
      get() { return state[name]; },
      set(value) { state[name] = value; }
    });
  }
  return { module: createMachineSimulationView(ctx), state, byId };
}

function teardown() {
  delete globalThis.document;
  delete globalThis.window;
}

test("updateMachinePreviewStats writes counts, distances and gcode", () => {
  const { module, byId } = setup();
  try {
    module.updateMachinePreviewStats({
      gcode: "G21\nM2",
      paths: [],
      stats: {
        workPathCount: 3,
        rapidMoveCount: 2,
        workDistanceMm: 123.456,
        travelDistanceMm: 10
      }
    });
    assert.match(byId("machine-preview-stats").textContent, /3 trajetórias/);
    assert.match(byId("machine-preview-stats").textContent, /123\.5 mm/);
    assert.equal(byId("machine-preview-code").textContent, "G21\nM2");
  } finally { teardown(); }
});

test("renderMachineSimulationView reports percent and status key", () => {
  const { module, byId } = setup();
  try {
    module.renderMachineSimulationView();
    assert.equal(byId("machine-simulation-progress").value, 25);
    assert.match(byId("machine-simulation-status").textContent, /simulationProgressStatus/);
    assert.match(byId("machine-simulation-status").textContent, /"percent":25/);
  } finally { teardown(); }
});

test("renderMachineSimulationProgress clamps live lines to the total", () => {
  const { module, state } = setup();
  try {
    module.renderMachineSimulationProgress(999, 100, "complete");
    assert.equal(state.machineSimulationTotal, 100);
    assert.equal(state.machineSimulationLiveLines, 100);
    assert.equal(state.machineSimulationState, "complete");
  } finally { teardown(); }
});

test("stopTimelinePlayback resets the play label", () => {
  const { module, byId } = setup();
  try {
    module.stopTimelinePlayback();
    assert.equal(byId("machine-timeline-play").textContent, "ui.dialogs.timelinePlay");
  } finally { teardown(); }
});
