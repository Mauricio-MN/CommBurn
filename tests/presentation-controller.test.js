import assert from "node:assert/strict";
import test from "node:test";
import { createDocument } from "../src/core/document.js";
import { createPresentationController } from "../src/ui/presentation-controller.js";

function makeElement(id = "") {
  return {
    id,
    value: "",
    checked: false,
    textContent: "",
    hidden: false,
    dataset: {},
    style: {},
    classList: { add() {}, remove() {}, toggle() {} },
    setAttribute() {},
    dispatchEvent() { return true; },
    append() {},
    querySelector: () => null,
    querySelectorAll: () => [],
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 10, height: 10 }),
    scrollIntoView() {},
    closest: () => null,
    click() {}
  };
}

function setup() {
  const elements = new Map();
  const byId = (id) => {
    if (!elements.has(id)) elements.set(id, makeElement(id));
    return elements.get(id);
  };
  globalThis.document = {
    body: makeElement("body"),
    querySelectorAll: () => [],
    querySelector: () => null
  };
  globalThis.window = { scrollX: 0, scrollY: 0, scrollTo() {} };
  const state = {
    currentDocument: createDocument({ widthMm: 180, heightMm: 120 }),
    selectedId: "a",
    selectedIds: ["a"],
    activeLayerId: "layer-1",
    nextId: 7,
    activeTool: "select",
    presentationActive: false,
    presentationSnapshot: null,
    presentationPaused: false,
    presentationRun: 0,
    presentationTarget: null,
    presentationInternalClose: false,
    machineSimulationPlan: null,
    machineSimulationDocument: null,
    machineSimulationPlayback: [],
    machineSimulationCompletedLines: 0,
    machineSimulationCanvasSize: null
  };
  const accessor = (name) => ({
    get() { return state[name]; },
    set(value) { state[name] = value; }
  });
  const ctx = {
    byId,
    i18n: { t: (key) => key },
    widthInput: byId("width"),
    heightInput: byId("height"),
    textInput: byId("text-content"),
    fontFamilyInput: byId("font-family"),
    fontSizeInput: byId("font-size"),
    readOrigin: () => ({ corner: "top-left", flipX: false, flipY: false }),
    setOrigin() {},
    normalizeFontFamily: (value) => String(value ?? "").trim() || "sans-serif",
    toolbar: { setTool() {} },
    syncInspector() {},
    renderPreview() {},
    commitHistory() {},
    showNotice() {},
    addText() {},
    addShape() {},
    readDocument: () => state.currentDocument,
    createMachinePlan: () => ({ gcode: "" }),
    showMachineSimulation() {},
    prepareRasters: async () => {},
    renderDocumentFields() {},
    selectObject() {},
    updateMachineControls() {},
    setMachineState() {},
    machineMaxSpindleSpeed: () => 1000,
    readJobPlacement: () => ({}),
    stopTimelinePlayback() {},
    showTimelinePreview() {}
  };
  for (const name of Object.keys(state)) {
    Object.defineProperty(ctx, name, accessor(name));
  }
  ctx.widthInput.value = "180";
  ctx.heightInput.value = "120";
  const controller = createPresentationController(ctx);
  return { controller, state, elements };
}

function teardown() {
  delete globalThis.document;
  delete globalThis.window;
}

test("setPresentationStep writes count, title and progress", () => {
  const { controller, elements } = setup();
  try {
    controller.setPresentationStep(2, "Title", "Description", 7);
    assert.equal(elements.get("presentation-step-count").textContent, "2 / 7");
    assert.equal(elements.get("presentation-title").textContent, "Title");
    assert.equal(elements.get("presentation-progress").value, 2);
    assert.equal(elements.get("presentation-progress").max, 7);
  } finally { teardown(); }
});

test("togglePresentationPlayback flips the paused flag and label", () => {
  const { controller, state, elements } = setup();
  try {
    state.presentationActive = true;
    controller.togglePresentationPlayback();
    assert.equal(state.presentationPaused, true);
    assert.equal(elements.get("presentation-toggle").textContent, "ui.presentation.resume");
    controller.togglePresentationPlayback();
    assert.equal(state.presentationPaused, false);
    assert.equal(elements.get("presentation-toggle").textContent, "ui.presentation.pause");
  } finally { teardown(); }
});

test("finishPresentation is a no-op while inactive", () => {
  const { controller, state } = setup();
  try {
    controller.finishPresentation();
    assert.equal(state.presentationRun, 0);
    assert.equal(state.presentationActive, false);
  } finally { teardown(); }
});

test("save and restore presentation state round-trips document and fields", () => {
  const { controller, state, elements } = setup();
  try {
    const snapshot = controller.savePresentationState();
    assert.equal(snapshot.nextId, 7);
    assert.equal(snapshot.values.width, "180");
    state.presentationSnapshot = snapshot;
    state.nextId = 99;
    elements.get("width").value = "50";
    controller.restorePresentationState();
    assert.equal(state.nextId, 7);
    assert.equal(elements.get("width").value, "180");
    assert.equal(state.presentationSnapshot, null);
  } finally { teardown(); }
});
