import assert from "node:assert/strict";
import test from "node:test";
import { createActionWiring } from "../src/ui/action-wiring.js";

function makeElement(id = "") {
  return {
    id,
    value: "",
    listeners: new Map(),
    addEventListener(type, handler) { this.listeners.set(type, handler); },
    querySelector: () => makeElement(),
    click() { this.listeners.get("click")?.(); },
    close() {}
  };
}

function setup({ dirty = false, elementCount = 0 } = {}) {
  const elements = new Map();
  const byId = (id) => {
    if (!elements.has(id)) elements.set(id, makeElement(id));
    return elements.get(id);
  };
  const actionButtons = new Map();
  globalThis.document = {
    querySelectorAll(selector) {
      if (selector.includes("button, input")) return [];
      if (!actionButtons.has(selector)) actionButtons.set(selector, [makeElement(selector)]);
      return actionButtons.get(selector);
    },
    addEventListener() {}
  };
  globalThis.ResizeObserver = class {
    observe() {}
  };
  globalThis.localStorage = { setItem() {} };
  const calls = { applyInterfaceLocale: 0, exportSvg: 0, finishPresentation: 0, addDocumentTab: 0, imported: [] };
  const state = {
    projectNameIsUserValue: false,
    presentationInternalClose: false,
    presentationActive: false
  };
  const ctx = {
    byId,
    i18n: { locale: "en", setLocale() {} },
    languageSelect: byId("language-select"),
    projectNameInput: byId("project-name"),
    stage: makeElement("stage"),
    rasterPreview: { updateSelectionScale() {} },
    resizeBoard() {},
    applyInterfaceLocale: () => { calls.applyInterfaceLocale += 1; },
    addDocumentTab: () => { calls.addDocumentTab += 1; ctx.documentTabs.push({ id: `tab-${calls.addDocumentTab}` }); },
    documentTabs: [{ id: "tab-0" }],
    history: { isDirty: () => dirty },
    currentDocument: { elements: Array.from({ length: elementCount }, () => ({})) },
    importSvgFile: async () => {},
    importProjectFile: async (file, options) => { calls.imported.push({ name: file.name, text: await file.text(), options }); },
    openImageEditor: async () => {},
    exportSvg: () => { calls.exportSvg += 1; },
    saveProject: async () => {},
    showMachinePreview() {},
    exportGcode: async () => {},
    beginPresentation() {},
    finishPresentation: () => { calls.finishPresentation += 1; },
    restartPresentation() {},
    togglePresentationPlayback() {},
    showNotice() {},
    formatError: (error) => String(error),
    FieldValidationError: class FieldValidationError extends RangeError {}
  };
  for (const name of Object.keys(state)) {
    Object.defineProperty(ctx, name, {
      get() { return state[name]; },
      set(value) { state[name] = value; }
    });
  }
  const module = createActionWiring(ctx);
  return { module, state, elements, actionButtons, calls, byId };
}

function teardown() {
  delete globalThis.document;
  delete globalThis.ResizeObserver;
  delete globalThis.localStorage;
  delete globalThis.commburnDesktop;
}

test("wiring applies the interface locale once at startup", () => {
  const { calls } = setup();
  try {
    assert.equal(calls.applyInterfaceLocale, 1);
  } finally { teardown(); }
});

test("data-action buttons dispatch to their handlers", () => {
  const { actionButtons, calls } = setup();
  try {
    actionButtons.get('[data-action="new"]')[0].click();
    actionButtons.get('[data-action="export"]')[0].click();
    assert.equal(calls.addDocumentTab, 1);
    assert.equal(calls.exportSvg, 1);
  } finally { teardown(); }
});

test("presentation exit button finishes the presentation", () => {
  const { byId, calls } = setup();
  try {
    byId("presentation-exit").click();
    assert.equal(calls.finishPresentation, 1);
  } finally { teardown(); }
});

test("project files opened by the desktop app replace an empty document", async () => {
  globalThis.commburnDesktop = {
    takeOpenedProjectFiles: async () => [{ name: "peca.cbj", filePath: "/obra/peca.cbj", size: 2, contents: "{}" }],
    onOpenedProjectFiles() {}
  };
  const { calls } = setup();
  try {
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(calls.addDocumentTab, 0);
    assert.deepEqual(calls.imported, [{ name: "peca.cbj", text: "{}", options: { filePath: "/obra/peca.cbj" } }]);
  } finally { teardown(); }
});

test("project files opened by the desktop app go to a new tab when work is unsaved", async () => {
  globalThis.commburnDesktop = {
    takeOpenedProjectFiles: async () => [{ name: "peca.cbj", filePath: "/obra/peca.cbj", size: 2, contents: "{}" }],
    onOpenedProjectFiles() {}
  };
  const { calls } = setup({ dirty: true, elementCount: 1 });
  try {
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(calls.addDocumentTab, 1);
    assert.equal(calls.imported.length, 1);
  } finally { teardown(); }
});

test("typing in the project name marks it as a user value", () => {
  const { byId, state } = setup();
  try {
    byId("project-name").listeners.get("input")();
    assert.equal(state.projectNameIsUserValue, true);
  } finally { teardown(); }
});
