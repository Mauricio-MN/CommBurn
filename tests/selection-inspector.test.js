import assert from "node:assert/strict";
import test from "node:test";
import { createDocument } from "../src/core/document.js";
import { createSelectionInspector } from "../src/ui/selection-inspector.js";

function makeElement(id = "") {
  return {
    id,
    value: "",
    checked: false,
    hidden: false,
    disabled: false,
    textContent: "",
    dataset: {},
    classList: { toggle() {}, contains: () => false },
    style: {},
    prepend() {},
    setAttribute() {},
    addEventListener() {},
    replaceChildren(...children) { this.children = children; },
    querySelectorAll: () => [],
    querySelector: () => null,
    closest: () => null
  };
}

function setup() {
  const elements = new Map();
  const byId = (id) => {
    if (!elements.has(id)) elements.set(id, makeElement(id));
    return elements.get(id);
  };
  globalThis.document = {
    activeElement: null,
    getElementById: () => null,
    createElement: () => makeElement()
  };
  globalThis.Option = class Option {
    constructor(text, value) { this.text = text; this.value = value; }
  };
  const calls = { renderPreview: 0, commitHistory: 0, renderSelectionOnly: 0, notices: [] };
  const state = {
    currentDocument: createDocument({
      widthMm: 180,
      heightMm: 120,
      elements: [
        { id: "a", type: "rect", xMm: 10, yMm: 10, widthMm: 20, heightMm: 10 },
        { id: "b", type: "ellipse", xMm: 40, yMm: 10, widthMm: 20, heightMm: 10 }
      ]
    }),
    selectedId: null,
    selectedIds: [],
    activeLayerId: null,
    missingFontElementIds: new Set(),
    movePreviewPendingDrop: false,
    movedNodesNeedTransformRefresh: false
  };
  state.activeLayerId = state.currentDocument.layers[0].id;
  const generatedLayerNames = new Map([[state.activeLayerId, { kind: "engraving" }]]);
  const module = createSelectionInspector({
    byId,
    i18n: { t: (key, values) => values ? `${key}:${JSON.stringify(values)}` : key },
    get currentDocument() { return state.currentDocument; },
    set currentDocument(value) { state.currentDocument = value; },
    get selectedId() { return state.selectedId; },
    set selectedId(value) { state.selectedId = value; },
    get selectedIds() { return state.selectedIds; },
    set selectedIds(value) { state.selectedIds = value; },
    get activeLayerId() { return state.activeLayerId; },
    set activeLayerId(value) { state.activeLayerId = value; },
    get missingFontElementIds() { return state.missingFontElementIds; },
    get movePreviewPendingDrop() { return state.movePreviewPendingDrop; },
    set movePreviewPendingDrop(value) { state.movePreviewPendingDrop = value; },
    get movedNodesNeedTransformRefresh() { return state.movedNodesNeedTransformRefresh; },
    set movedNodesNeedTransformRefresh(value) { state.movedNodesNeedTransformRefresh = value; },
    generatedLayerNames,
    removeButton: makeElement("remove-selection"),
    artboard: makeElement("artboard"),
    objects: makeElement("objects"),
    layersPanel: { render() {}, root: makeElement() },
    syncQuickProperties() {},
    updateMachineControls() {},
    renderSelectionOnly: () => { calls.renderSelectionOnly += 1; },
    renderPreview: () => { calls.renderPreview += 1; },
    commitHistory: () => { calls.commitHistory += 1; },
    showNotice: (error) => calls.notices.push(error),
    readDocument: () => state.currentDocument,
    renderJobMarkers() {},
    renderSelectionStatus() {},
    drawSizeHandles() {}
  });
  return { module, state, elements, calls };
}

function teardown() {
  delete globalThis.document;
  delete globalThis.Option;
}

test("selectObject updates selection state and inspector fields", () => {
  const { module, state, elements } = setup();
  try {
    module.selectObject("a");
    assert.deepEqual(state.selectedIds, ["a"]);
    assert.equal(state.selectedId, "a");
    assert.equal(elements.get("object-inspector").hidden, false);
    assert.equal(elements.get("object-x").value, 10);
    assert.equal(elements.get("object-width").min, "0.1");
    module.selectObject(null);
    assert.deepEqual(state.selectedIds, []);
    assert.equal(elements.get("object-inspector").hidden, true);
  } finally { teardown(); }
});

test("changeSelection dedupes, drops unknown ids and ignores no-op changes", () => {
  const { module, state, calls } = setup();
  try {
    module.changeSelection(["a", "a", "missing", "b"]);
    assert.deepEqual(state.selectedIds, ["a", "b"]);
    assert.equal(state.selectedId, "b");
    const renders = calls.renderSelectionOnly;
    module.changeSelection(["a", "b"]);
    assert.equal(calls.renderSelectionOnly, renders);
  } finally { teardown(); }
});

test("updateSelected patches through createDocument and commits history", () => {
  const { module, state, calls } = setup();
  try {
    module.selectObject("a");
    module.updateSelected({ xMm: 25 });
    assert.equal(state.currentDocument.elements[0].xMm, 25);
    assert.equal(calls.commitHistory, 1);
    assert.ok(calls.renderPreview >= 1);
  } finally { teardown(); }
});

test("updateMany applies patches and refuses locked layers via notice", () => {
  const { module, state, calls } = setup();
  try {
    module.updateMany([{ id: "a", patch: { xMm: 30 } }, { id: "b", patch: { yMm: 15 } }]);
    assert.equal(state.currentDocument.elements[0].xMm, 30);
    assert.equal(state.currentDocument.elements[1].yMm, 15);
    state.currentDocument = createDocument({
      ...state.currentDocument,
      layers: state.currentDocument.layers.map((layer) => ({ ...layer, locked: true }))
    });
    module.updateMany([{ id: "a", patch: { xMm: 99 } }]);
    assert.equal(state.currentDocument.elements[0].xMm, 30);
    assert.equal(calls.notices.length, 1);
  } finally { teardown(); }
});

test("getLayerDisplayName resolves generated names and keeps custom names", () => {
  const { module, state } = setup();
  try {
    const layer = state.currentDocument.layers[0];
    assert.equal(module.getLayerDisplayName(layer, 0), "ui.layers.defaultEngravingName");
    assert.equal(module.getLayerDisplayName({ id: "custom", name: "Corte" }, 1), "Corte");
  } finally { teardown(); }
});
