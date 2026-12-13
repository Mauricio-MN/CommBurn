import assert from "node:assert/strict";
import test from "node:test";
import { createDocument } from "../src/core/document.js";
import { createDocumentTabs } from "../src/ui/document-tabs.js";

function makeElement(id = "") {
  return {
    id,
    value: "",
    hidden: false,
    textContent: "",
    className: "",
    type: "",
    dataset: {},
    children: [],
    addEventListener() {},
    setAttribute() {},
    append(...children) { this.children.push(...children); },
    replaceChildren(...children) { this.children = children; }
  };
}

function setup() {
  const elements = new Map();
  const byId = (id) => {
    if (!elements.has(id)) elements.set(id, makeElement(id));
    return elements.get(id);
  };
  byId("start-mode").value = "absolute";
  byId("work-system").value = "";
  byId("image-mode").value = "grayscale";
  byId("project-name").value = "Trabalho 1";
  globalThis.document = { createElement: () => makeElement() };
  globalThis.window = { confirm: () => true };
  const state = {
    currentDocument: createDocument({
      widthMm: 180,
      heightMm: 120,
      elements: [{ id: "a", type: "rect", xMm: 1, yMm: 1, widthMm: 10, heightMm: 10 }]
    }),
    history: { id: "history-1" },
    activeLayerId: null,
    selectedId: "a",
    selectedIds: ["a"],
    projectNameIsUserValue: true,
    machineBusy: false,
    presentationActive: false,
    activeDocumentTabId: "tab-1",
    documentTabSequence: 1
  };
  state.activeLayerId = state.currentDocument.layers[0].id;
  const documentTabs = [{ id: "tab-1", state: null }];
  const ctx = {
    byId,
    i18n: { t: (key) => key },
    documentTabs,
    generatedLayerNames: new Map(),
    widthInput: byId("width"),
    heightInput: byId("height"),
    startAnchorInput: { value: "top-left" },
    projectNameInput: byId("project-name"),
    setOrigin() {},
    setStartAnchor(point) { ctx.startAnchorInput.value = point; },
    syncInspector() {},
    renderPreview() {},
    renderSaveState() {},
    renderLayers() {},
    showNotice() {},
    newDocument() {
      state.currentDocument = createDocument({ widthMm: 180, heightMm: 120 });
      state.selectedIds = [];
      state.selectedId = null;
    }
  };
  for (const name of Object.keys(state)) {
    Object.defineProperty(ctx, name, {
      get() { return state[name]; },
      set(value) { state[name] = value; }
    });
  }
  return { module: createDocumentTabs(ctx), state, elements, documentTabs, ctx };
}

function teardown() {
  delete globalThis.document;
  delete globalThis.window;
}

test("placement controls round-trip and toggle the anchor field", () => {
  const { module, elements } = setup();
  try {
    module.applyPlacementControls({
      startMode: "head",
      startAnchor: "center",
      workSystem: "G54",
      imageMode: "dither"
    });
    assert.deepEqual(module.readPlacementControls(), {
      startMode: "head",
      startAnchor: "center",
      workSystem: "G54",
      imageMode: "dither"
    });
    assert.equal(elements.get("start-anchor-field").hidden, false);
    module.applyPlacementControls(module.DEFAULT_PLACEMENT);
    assert.equal(elements.get("start-anchor-field").hidden, true);
  } finally { teardown(); }
});

test("adding and switching tabs preserves each document", () => {
  const { module, state, documentTabs } = setup();
  try {
    module.addDocumentTab();
    assert.equal(documentTabs.length, 2);
    assert.equal(state.activeDocumentTabId, "tab-2");
    assert.equal(state.currentDocument.elements.length, 0);
    module.switchDocumentTab("tab-1");
    assert.equal(state.activeDocumentTabId, "tab-1");
    assert.equal(state.currentDocument.elements.length, 1);
    assert.deepEqual(state.selectedIds, ["a"]);
  } finally { teardown(); }
});

test("closing the active tab falls back to the previous tab", () => {
  const { module, state, documentTabs } = setup();
  try {
    module.addDocumentTab();
    module.closeDocumentTab("tab-2");
    assert.equal(documentTabs.length, 1);
    assert.equal(state.activeDocumentTabId, "tab-1");
    assert.equal(state.currentDocument.elements.length, 1);
    module.closeDocumentTab("tab-1");
    assert.equal(documentTabs.length, 1);
  } finally { teardown(); }
});

test("restoreDocument drops selection ids that no longer exist", () => {
  const { module, state } = setup();
  try {
    module.restoreDocument(createDocument({ widthMm: 100, heightMm: 80 }));
    assert.equal(state.currentDocument.widthMm, 100);
    assert.deepEqual(state.selectedIds, []);
    assert.equal(state.selectedId, null);
  } finally { teardown(); }
});
