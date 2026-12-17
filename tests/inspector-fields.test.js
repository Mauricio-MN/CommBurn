import assert from "node:assert/strict";
import test from "node:test";
import { createDocument } from "../src/core/document.js";
import { createInspectorFields } from "../src/ui/inspector-fields.js";

const PNG_1X1 = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=";

function makeElement(id = "") {
  return {
    id,
    value: "",
    checked: false,
    hidden: false,
    textContent: "",
    min: "",
    max: "",
    dataset: {},
    listeners: {},
    addEventListener(type, listener) { this.listeners[type] = listener; },
    querySelectorAll: () => [],
    querySelector: () => null,
    closest: () => null,
    getAttribute: () => null,
    setAttribute() {},
    removeAttribute() {},
    setCustomValidity() {},
    focus() {},
    scrollIntoView() {},
    matches: () => false
  };
}

function setup(overrides = {}) {
  const elements = new Map();
  const byId = (id) => {
    if (!elements.has(id)) elements.set(id, makeElement(id));
    return elements.get(id);
  };
  byId("width").value = "180";
  byId("height").value = "120";
  const calls = { patches: [], notices: [], renderPreview: 0, commitHistory: 0 };
  const state = {
    currentDocument: createDocument({
      widthMm: 180,
      heightMm: 120,
      elements: [{
        id: "img",
        type: "image",
        xMm: 10,
        yMm: 10,
        widthMm: 50,
        heightMm: 25,
        imageDataUri: PNG_1X1,
        preserveAspectRatio: "xMidYMid meet"
      }]
    }),
    selectedId: "img",
    selectedIds: ["img"],
    activeLayerId: null,
    projectNameIsUserValue: true
  };
  state.activeLayerId = state.currentDocument.layers[0].id;
  const ctx = {
    byId,
    i18n: { t: (key) => key },
    widthInput: byId("width"),
    heightInput: byId("height"),
    originInput: byId("origin"),
    flipXInput: byId("flip-x"),
    flipYInput: byId("flip-y"),
    textInput: byId("text-content"),
    projectNameInput: byId("project-name"),
    removeButton: byId("remove-selection"),
    generatedLayerNames: new Map(),
    history: { markUnsaved() {} },
    pathEditor: { open() {} },
    readDocument: () => state.currentDocument,
    setOrigin() {},
    applyPlacementControls() {},
    DEFAULT_PLACEMENT: Object.freeze({ startMode: "absolute" }),
    numberFrom: (input) => Number(input.value),
    normalizeFontFamily: (value) => String(value ?? "").trim() || "sans-serif",
    updateSelected: (patch) => calls.patches.push(patch),
    updateMany() {},
    syncInspector() {},
    renderPreview: () => { calls.renderPreview += 1; },
    commitHistory: () => { calls.commitHistory += 1; },
    updateMachineControls() {},
    showNotice: (message) => calls.notices.push(message),
    addText() {},
    addShape() {},
    removeSelectedObject() {},
    duplicateSelectedObject() {}
  };
  Object.defineProperties(ctx, overrides);
  for (const name of Object.keys(state)) {
    Object.defineProperty(ctx, name, {
      get() { return state[name]; },
      set(value) { state[name] = value; }
    });
  }
  return { module: createInspectorFields(ctx), state, elements, calls };
}

test("selection actions are read on click, not while the inspector is wired", () => {
  let ready = false;
  const calls = { remove: 0, duplicate: 0 };
  const lazyAction = (key) => ({
    get() {
      if (!ready) throw new ReferenceError(`${key} before initialization`);
      return () => { calls[key] += 1; };
    }
  });
  const { elements } = setup({
    removeSelectedObject: lazyAction("remove"),
    duplicateSelectedObject: lazyAction("duplicate")
  });
  ready = true;
  elements.get("remove-selection").listeners.click();
  elements.get("duplicate-selection").listeners.click();
  assert.deepEqual(calls, { remove: 1, duplicate: 1 });
});

test("resizing a raster image through the inspector stretches it to the new box", () => {
  const { module, elements, calls } = setup();
  const input = elements.get("object-width") ?? { id: "object-width", value: "80" };
  module.updateSelectedFromInput({ id: "object-width", value: "80" });
  assert.deepEqual(calls.patches, [{ widthMm: 80, preserveAspectRatio: "none" }]);
  assert.ok(input);
});

test("lock-ratio scales the other dimension proportionally", () => {
  const { module, elements, calls } = setup();
  elements.set("object-lock-ratio", { ...makeElement("object-lock-ratio"), checked: true });
  module.updateSelectedFromInput({ id: "object-width", value: "100" });
  assert.deepEqual(calls.patches, [{ widthMm: 100, heightMm: 50, preserveAspectRatio: "none" }]);
});

test("text and font inputs patch the selected element", () => {
  const { module, calls } = setup();
  module.updateSelectedFromInput({ id: "object-text", value: "Novo" });
  module.updateSelectedFromInput({ id: "object-font", value: " Georgia " });
  module.updateSelectedFromInput({ id: "object-font-bold", checked: true });
  assert.deepEqual(calls.patches, [
    { text: "Novo" },
    { fontFamily: "Georgia" },
    { fontWeight: "bold" }
  ]);
});

test("syncQuickProperties hides the panel without a selection", () => {
  const { module, state, elements } = setup();
  state.selectedIds = [];
  state.selectedId = null;
  module.syncQuickProperties();
  assert.equal(elements.get("quick-properties").hidden, true);
});

test("newDocument resets to a blank 180x120 document", () => {
  const { module, state, elements } = setup();
  module.newDocument();
  assert.equal(state.currentDocument.widthMm, 180);
  assert.equal(state.currentDocument.elements.length, 0);
  assert.deepEqual(state.selectedIds, []);
  assert.equal(elements.get("width").value, "180");
  assert.equal(state.projectNameIsUserValue, false);
});

test("renderDocumentFields rejects invalid dimensions without rendering", () => {
  const { module, elements, calls } = setup();
  elements.get("width").value = "abc";
  globalThis.document = { createElement: () => makeElement() };
  try {
    module.renderDocumentFields();
  } finally {
    delete globalThis.document;
  }
  assert.equal(calls.renderPreview, 0);
});
