import assert from "node:assert/strict";
import test from "node:test";
import { createDocument } from "../src/core/document.js";
import { createAppShell } from "../src/ui/app-shell.js";

function setup() {
  globalThis.document = {
    documentElement: {},
    title: "",
    querySelectorAll: () => []
  };
  globalThis.window = { addEventListener() {} };
  const state = {
    currentDocument: createDocument({
      widthMm: 180,
      heightMm: 120,
      elements: [{ id: "a", type: "rect", xMm: 1, yMm: 1, widthMm: 10, heightMm: 10 }]
    }),
    presentationActive: false,
    projectNameIsUserValue: false,
    activeDocumentTabId: "tab-1",
    history: {
      pushed: [],
      dirty: true,
      push(documentModel) { this.pushed.push(documentModel); },
      isDirty() { return this.dirty; }
    }
  };
  const saveStateBadge = { dataset: {}, textContent: "" };
  const ctx = {
    i18n: { locale: "pt-BR", t: (key) => key },
    widthInput: { value: "200" },
    heightInput: { value: "100" },
    readOrigin: () => ({ corner: "bottom-left", flipX: true, flipY: false }),
    languageSelect: { value: "" },
    projectNameInput: { value: "" },
    saveStateBadge,
    toolbar: { setTranslator() {} },
    layersPanel: { setTranslator() {} },
    documentTabs: [{ id: "tab-1", state: null }],
    renderDocumentTabs() {},
    renderActiveToolStatus() {},
    renderSelectionStatus() {},
    renderInspectorLocale() {},
    renderLayersForLocale() {},
    updateMachineControls() {},
    renderMachineState() {}
  };
  for (const name of Object.keys(state)) {
    Object.defineProperty(ctx, name, {
      get() { return state[name]; },
      set(value) { state[name] = value; }
    });
  }
  return { module: createAppShell(ctx), state, saveStateBadge, ctx };
}

function teardown() {
  delete globalThis.document;
  delete globalThis.window;
}

test("readDocument combines field dimensions and origin with document content", () => {
  const { module } = setup();
  try {
    const documentModel = module.readDocument();
    assert.equal(documentModel.widthMm, 200);
    assert.equal(documentModel.heightMm, 100);
    assert.equal(documentModel.origin.corner, "bottom-left");
    assert.equal(documentModel.elements.length, 1);
  } finally { teardown(); }
});

test("commitHistory pushes snapshots except during presentation", () => {
  const { module, state } = setup();
  try {
    module.commitHistory();
    assert.equal(state.history.pushed.length, 1);
    state.presentationActive = true;
    module.commitHistory();
    assert.equal(state.history.pushed.length, 1);
  } finally { teardown(); }
});

test("hasUnsavedProjects requires dirty history and content", () => {
  const { module, state } = setup();
  try {
    assert.equal(module.hasUnsavedProjects(), true);
    state.history.dirty = false;
    assert.equal(module.hasUnsavedProjects(), false);
  } finally { teardown(); }
});

test("renderSaveState reflects dirty state on the badge", () => {
  const { module, state, saveStateBadge } = setup();
  try {
    module.renderSaveState();
    assert.equal(saveStateBadge.dataset.savedState, "unsaved");
    state.history.dirty = false;
    module.renderSaveState();
    assert.equal(saveStateBadge.dataset.savedState, "saved");
  } finally { teardown(); }
});
