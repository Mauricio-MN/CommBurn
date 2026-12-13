import assert from "node:assert/strict";
import test from "node:test";
import { createDocument } from "../src/core/document.js";
import { createEditorWiring } from "../src/ui/editor-wiring.js";

const PNG_1X1 = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=";

function makeElement(id = "") {
  return {
    id,
    value: "",
    textContent: "",
    disabled: false,
    dataset: {},
    style: {},
    children: [],
    classList: { toggle() {}, add() {}, remove() {} },
    setAttribute() {},
    getAttribute: () => null,
    addEventListener() {},
    append(...children) { this.children.push(...children); },
    replaceChildren(...children) { this.children = children; },
    querySelector: () => makeElement(),
    querySelectorAll: () => [],
    contains: () => false,
    closest: () => null,
    close() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 720, height: 480 })
  };
}

function setup() {
  const elements = new Map();
  const byId = (id) => {
    if (!elements.has(id)) elements.set(id, makeElement(id));
    return elements.get(id);
  };
  globalThis.document = {
    createElement: () => makeElement(),
    getElementById: () => null,
    addEventListener() {},
    querySelectorAll: () => []
  };
  const calls = { patches: [], resizeBoard: 0 };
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
        heightMm: 50,
        imageDataUri: PNG_1X1,
        preserveAspectRatio: "xMidYMid meet"
      }]
    }),
    selectedId: "img",
    selectedIds: ["img"],
    activeTool: "select",
    viewZoom: 1,
    movedNodesNeedTransformRefresh: false,
    rasterImageEditor: null,
    pendingImageEdit: null,
    imageVectorPreviewSequence: 0,
    imageVectorResult: null,
    imageVectorColors: new Set(),
    imageVectorSourceId: null,
    history: { undo: () => null, redo: () => null }
  };
  const stage = {
    ...makeElement("stage"),
    clientWidth: 1000,
    clientHeight: 700,
    clientLeft: 0,
    clientTop: 0,
    scrollLeft: 0,
    scrollTop: 0
  };
  const ctx = {
    byId,
    i18n: { t: (key) => key },
    artboard: makeElement("artboard"),
    stage,
    zoomOutButton: byId("zoom-out"),
    zoomInButton: byId("zoom-in"),
    zoomResetButton: byId("zoom-reset"),
    rasterPreview: { updateSelectionScale() {} },
    resizeBoard: () => { calls.resizeBoard += 1; },
    drawSizeHandles() {},
    renderActiveToolStatus() {},
    revealInspector() {},
    selectObjectWithOptions() {},
    selectObjects() {},
    selectObject() {},
    showNotice() {},
    showObjectContextMenu() {},
    updateSelected: (patch) => calls.patches.push(patch),
    updateMany() {},
    previewMoveSelection() {},
    snapMoveDelta: (ids, bounds, delta) => delta,
    previewMatrixSelection() {},
    previewElementSelection() {},
    clearMovePreview() {},
    commitHistory() {},
    renderPreview() {},
    restoreDocument() {},
    exportSvg() {},
    saveProject: async () => {},
    removeSelectedObject() {},
    changeSelection() {},
    duplicateSelectedObject() {},
    copySelectedObjects() {},
    pasteCopiedObjects() {},
    addText() {},
    showShortcuts() {},
    openPathEditor() {},
    loadNaturalRatio: async () => 2,
    openImageEditor: async () => {},
    openImageVectorizer() {},
    applyImageVectorization() {},
    applyImageEdit: async () => {},
    cancelImageTracePreview() {},
    updateImageVectorPreview: async () => {},
    updateImageVectorStyleControls() {}
  };
  for (const name of Object.keys(state)) {
    Object.defineProperty(ctx, name, {
      get() { return state[name]; },
      set(value) { state[name] = value; }
    });
  }
  return { module: createEditorWiring(ctx), state, elements, calls };
}

function teardown() {
  delete globalThis.document;
}

test("toolbar starts on the select tool and switching updates state", () => {
  const { module, state } = setup();
  try {
    assert.equal(module.toolbar.getActiveTool(), "select");
    module.toolbar.setTool("move");
    assert.equal(state.activeTool, "move");
  } finally { teardown(); }
});

test("setViewZoom clamps, resizes the board and updates controls", () => {
  const { module, state, elements, calls } = setup();
  try {
    module.setViewZoom(2);
    assert.equal(state.viewZoom, 2);
    assert.equal(elements.get("zoom-reset").textContent, "200%");
    assert.ok(calls.resizeBoard >= 1);
    module.setViewZoom(1000);
    assert.ok(state.viewZoom <= 16);
    assert.equal(elements.get("zoom-in").disabled, true);
  } finally { teardown(); }
});

test("restoreSelectedProportion stretches a raster image to the restored box", async () => {
  const { module, calls } = setup();
  try {
    await module.restoreSelectedProportion();
    assert.equal(calls.patches.length, 1);
    assert.equal(calls.patches[0].preserveAspectRatio, "none");
  } finally { teardown(); }
});
