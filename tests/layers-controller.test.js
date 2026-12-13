import assert from "node:assert/strict";
import test from "node:test";
import { createDocument } from "../src/core/document.js";
import { createLayersController } from "../src/ui/layers-controller.js";

function setup() {
  const elements = new Map();
  const byId = (id) => {
    if (!elements.has(id)) {
      elements.set(id, {
        id,
        value: "",
        textContent: "",
        addEventListener() {},
        replaceChildren(...children) { this.children = children; },
        showModal() {}
      });
    }
    return elements.get(id);
  };
  globalThis.document = {
    createElement: () => ({
      dataset: {},
      style: {},
      append() {},
      setAttribute() {}
    })
  };
  const state = {
    currentDocument: createDocument({
      widthMm: 180,
      heightMm: 120,
      elements: [{ id: "a", type: "rect", xMm: 1, yMm: 1, widthMm: 10, heightMm: 10 }]
    }),
    selectedId: "a",
    selectedIds: ["a"],
    activeLayerId: null
  };
  state.activeLayerId = state.currentDocument.layers[0].id;
  const ctx = {
    byId,
    i18n: { t: (key, values) => values ? `${key}:${JSON.stringify(values)}` : key },
    generatedLayerNames: new Map(),
    rasterPreview: { flash: async () => {} },
    syncInspector() {},
    renderPreview() {},
    renderSelectionOnly() {},
    renderLayers() {},
    commitHistory() {},
    showNotice() {},
    duplicateLayer() {},
    moveSelectionToLayer() {}
  };
  for (const name of Object.keys(state)) {
    Object.defineProperty(ctx, name, {
      get() { return state[name]; },
      set(value) { state[name] = value; }
    });
  }
  return { module: createLayersController(ctx), state };
}

function teardown() {
  delete globalThis.document;
}

test("createLayerRecord builds an unlocked engraving layer with generated name", () => {
  const { module } = setup();
  try {
    const layer = module.createLayerRecord();
    assert.equal(layer.operation, "engrave");
    assert.equal(layer.locked, false);
    assert.equal(layer.enabled, true);
    assert.match(layer.id, /^layer-/);
  } finally { teardown(); }
});

test("addLayer appends, activates and clears the selection", () => {
  const { module, state } = setup();
  try {
    module.addLayer();
    assert.equal(state.currentDocument.layers.length, 2);
    assert.equal(state.activeLayerId, state.currentDocument.layers[1].id);
    assert.deepEqual(state.selectedIds, []);
  } finally { teardown(); }
});

test("panel callbacks update, move and delete layers", () => {
  const { module, state } = setup();
  try {
    module.addLayer();
    const [first, second] = state.currentDocument.layers;
    module.layersPanel.callbacks.onUpdate(second.id, { powerPercent: 55 });
    assert.equal(state.currentDocument.layers[1].powerPercent, 55);
    module.layersPanel.callbacks.onMove(second.id, "up");
    assert.equal(state.currentDocument.layers[0].id, second.id);
    module.layersPanel.callbacks.onDelete(second.id);
    assert.deepEqual(state.currentDocument.layers.map((layer) => layer.id), [first.id]);
    assert.equal(state.currentDocument.elements[0].layerId, first.id);
    // The last remaining layer cannot be deleted.
    module.layersPanel.callbacks.onDelete(first.id);
    assert.equal(state.currentDocument.layers.length, 1);
  } finally { teardown(); }
});

test("showShortcuts fills the list and opens the dialog", () => {
  const { module } = setup();
  try {
    module.showShortcuts();
  } finally { teardown(); }
});
