import assert from "node:assert/strict";
import test from "node:test";
import { createDocument } from "../src/core/document.js";
import { createSelectionOps } from "../src/ui/selection-ops.js";

function setup() {
  const elements = new Map();
  const byId = (id) => {
    if (!elements.has(id)) {
      elements.set(id, {
        id,
        value: "",
        hidden: true,
        dataset: {},
        style: {},
        addEventListener() {},
        replaceChildren() {},
        append() {},
        querySelector: () => null,
        getBoundingClientRect: () => ({ width: 100, height: 100 }),
        contains: () => false
      });
    }
    return elements.get(id);
  };
  globalThis.document = {
    createElement: () => ({ dataset: {}, style: {}, append() {} }),
    addEventListener() {},
    execCommand() {}
  };
  const calls = { notices: [], commitHistory: 0 };
  const state = {
    currentDocument: createDocument({
      widthMm: 180,
      heightMm: 120,
      elements: [
        { id: "a", type: "rect", xMm: 10, yMm: 10, widthMm: 20, heightMm: 10 },
        { id: "b", type: "ellipse", xMm: 40, yMm: 10, widthMm: 20, heightMm: 10 }
      ]
    }),
    selectedId: "a",
    selectedIds: ["a"],
    activeLayerId: null,
    nextId: 1,
    copiedElements: [],
    pasteSequence: 0
  };
  state.activeLayerId = state.currentDocument.layers[0].id;
  const ctx = {
    byId,
    i18n: { t: (key, values) => values ? `${key}:${JSON.stringify(values)}` : key },
    noticeLog: { value: "", select() {} },
    generatedLayerNames: new Map(),
    readDocument: () => state.currentDocument,
    getLayerDisplayName: (layer) => layer.name,
    selectObjectWithOptions() {},
    revealInspector() {},
    syncInspector() {},
    renderPreview() {},
    commitHistory: () => { calls.commitHistory += 1; },
    showNotice: (message) => calls.notices.push(message)
  };
  for (const name of Object.keys(state)) {
    Object.defineProperty(ctx, name, {
      get() { return state[name]; },
      set(value) { state[name] = value; }
    });
  }
  return { module: createSelectionOps(ctx), state, calls };
}

function teardown() {
  delete globalThis.document;
}

test("copy and paste offset by 5mm per paste into the active layer", () => {
  const { module, state } = setup();
  try {
    module.copySelectedObjects();
    module.pasteCopiedObjects();
    assert.equal(state.currentDocument.elements.length, 3);
    const pasted = state.currentDocument.elements.at(-1);
    assert.equal(pasted.xMm, 15);
    assert.equal(pasted.yMm, 15);
    assert.deepEqual(state.selectedIds, [pasted.id]);
    module.pasteCopiedObjects();
    assert.equal(state.currentDocument.elements.at(-1).xMm, 20);
  } finally { teardown(); }
});

test("duplicateSelectedObject clones with a 5mm offset and selects the copies", () => {
  const { module, state } = setup();
  try {
    module.duplicateSelectedObject();
    assert.equal(state.currentDocument.elements.length, 3);
    const duplicate = state.currentDocument.elements.at(-1);
    assert.equal(duplicate.xMm, 15);
    assert.deepEqual(state.selectedIds, [duplicate.id]);
  } finally { teardown(); }
});

test("removeSelectedObject removes the selection and clears it", () => {
  const { module, state } = setup();
  try {
    module.removeSelectedObject();
    assert.deepEqual(state.currentDocument.elements.map((element) => element.id), ["b"]);
    assert.deepEqual(state.selectedIds, []);
    assert.equal(state.selectedId, null);
  } finally { teardown(); }
});

test("duplicateLayer copies the layer and its elements right after the source", () => {
  const { module, state } = setup();
  try {
    const sourceId = state.currentDocument.layers[0].id;
    module.duplicateLayer(sourceId);
    assert.equal(state.currentDocument.layers.length, 2);
    assert.equal(state.currentDocument.elements.length, 4);
    const duplicate = state.currentDocument.layers[1];
    assert.equal(state.activeLayerId, duplicate.id);
    assert.equal(
      state.currentDocument.elements.filter((element) => element.layerId === duplicate.id).length,
      2
    );
  } finally { teardown(); }
});

test("locked layers block removal with a notice", () => {
  const { module, state, calls } = setup();
  try {
    state.currentDocument = createDocument({
      ...state.currentDocument,
      layers: state.currentDocument.layers.map((layer) => ({ ...layer, locked: true }))
    });
    module.removeSelectedObject();
    assert.equal(state.currentDocument.elements.length, 2);
    assert.equal(calls.notices.length, 1);
  } finally { teardown(); }
});
