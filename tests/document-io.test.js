import assert from "node:assert/strict";
import test from "node:test";
import { createDocument } from "../src/core/document.js";
import { serializeProject } from "../src/core/project.js";
import { createDocumentIo } from "../src/ui/document-io.js";

function setup() {
  const elements = new Map();
  const byId = (id) => {
    if (!elements.has(id)) {
      elements.set(id, { id, value: "", checked: false, textContent: "" });
    }
    return elements.get(id);
  };
  byId("text-content").value = "Olá";
  byId("font-family").value = " Arial ";
  byId("font-size").value = "10";
  byId("new-x").value = "5";
  byId("new-y").value = "6";
  byId("new-shape-type").value = "rect";
  byId("new-shape-width").value = "30";
  byId("new-shape-height").value = "12";
  const calls = { downloads: [], notices: [], commitHistory: 0 };
  const state = {
    currentDocument: createDocument({ widthMm: 180, heightMm: 120 }),
    selectedId: null,
    selectedIds: [],
    activeLayerId: null,
    nextId: 1,
    projectNameIsUserValue: false,
    missingFontElementIds: new Set()
  };
  state.activeLayerId = state.currentDocument.layers[0].id;
  const history = {
    fileTarget: null,
    markedSaved: [],
    markSaved(target) { this.markedSaved.push(target); },
    reset() {}
  };
  const io = createDocumentIo({
    byId,
    i18n: { t: (key) => key },
    get currentDocument() { return state.currentDocument; },
    set currentDocument(value) { state.currentDocument = value; },
    get selectedId() { return state.selectedId; },
    set selectedId(value) { state.selectedId = value; },
    get selectedIds() { return state.selectedIds; },
    set selectedIds(value) { state.selectedIds = value; },
    get activeLayerId() { return state.activeLayerId; },
    set activeLayerId(value) { state.activeLayerId = value; },
    get nextId() { return state.nextId; },
    set nextId(value) { state.nextId = value; },
    get projectNameIsUserValue() { return state.projectNameIsUserValue; },
    set projectNameIsUserValue(value) { state.projectNameIsUserValue = value; },
    get missingFontElementIds() { return state.missingFontElementIds; },
    history,
    generatedLayerNames: new Map(),
    textInput: byId("text-content"),
    fontFamilyInput: byId("font-family"),
    fontSizeInput: byId("font-size"),
    widthInput: byId("width"),
    heightInput: byId("height"),
    projectNameInput: byId("project-name"),
    readDocument: () => state.currentDocument,
    normalizeFontFamily: (value) => String(value ?? "").trim() || "sans-serif",
    numberFrom: (input) => Number(input.value),
    syncInspector() {},
    renderPreview() {},
    renderSaveState() {},
    commitHistory: () => { calls.commitHistory += 1; },
    showNotice: (message) => calls.notices.push(message),
    downloadFile: (contents, filename, type) => calls.downloads.push({ contents, filename, type }),
    getProjectFilename: (extension) => `trabalho.${extension}`,
    setOrigin() {},
    createLayerRecord: () => ({ id: "layer-new" })
  });
  return { io, state, elements, calls, history };
}

test("addText creates a selected text element with normalized font", () => {
  const { io, state, calls } = setup();
  io.addText();
  const [element] = state.currentDocument.elements;
  assert.equal(element.type, "text");
  assert.equal(element.text, "Olá");
  assert.equal(element.fontFamily, "Arial");
  assert.equal(element.fontSizeMm, 10);
  assert.deepEqual(state.selectedIds, [element.id]);
  assert.equal(calls.commitHistory, 1);
});

test("addShape creates a selected shape and rejects a zero-length line", () => {
  const { io, state, elements } = setup();
  io.addShape();
  assert.equal(state.currentDocument.elements[0].type, "rect");
  assert.equal(state.currentDocument.elements[0].widthMm, 30);
  elements.get("new-shape-type").value = "line";
  elements.get("new-shape-width").value = "0";
  elements.get("new-shape-height").value = "0";
  assert.throws(() => io.addShape(), RangeError);
});

test("exportSvg downloads millimetre SVG and saveProject falls back to download", async () => {
  const { io, calls, history } = setup();
  io.exportSvg();
  assert.equal(calls.downloads[0].filename, "trabalho.svg");
  assert.match(calls.downloads[0].contents, /<svg/);
  await io.saveProject();
  assert.equal(calls.downloads[1].filename, "trabalho.commburn.json");
  assert.equal(history.markedSaved.length, 1);
});

test("importProjectFile loads a serialized project and resets selection", async () => {
  const { io, state, elements } = setup();
  const documentModel = createDocument({ widthMm: 100, heightMm: 80 });
  const file = {
    name: "peca.commburn.json",
    size: 100,
    text: async () => serializeProject(documentModel)
  };
  await io.importProjectFile(file);
  assert.equal(state.currentDocument.widthMm, 100);
  assert.equal(elements.get("project-name").value, "peca");
  assert.deepEqual(state.selectedIds, []);
  assert.equal(state.projectNameIsUserValue, true);
});

test("importSvgFile rejects wrong extension and oversized files", async () => {
  const { io } = setup();
  await assert.rejects(() => io.importSvgFile({ name: "x.png", size: 10 }), /extensão \.svg/);
  await assert.rejects(
    () => io.importSvgFile({ name: "x.svg", size: 11 * 1024 * 1024 }),
    RangeError
  );
});

test("importProjectFile offers known corrections for older versions and honours cancel/apply", async () => {
  const legacy = JSON.stringify({
    format: "commburn-project",
    version: 1,
    document: { widthMm: 50, heightMm: 40, elements: [] }
  });
  const file = { name: "antigo.commburn.json", size: legacy.length, text: async () => legacy };

  for (const [returnValue, expectedWidth] of [["cancel", 180], ["apply", 50]]) {
    const { io, state, elements } = setup();
    const dialog = elements.get("project-correction-dialog") ?? (() => {
      const created = { id: "project-correction-dialog", returnValue: "", listeners: [] };
      created.addEventListener = (type, listener) => created.listeners.push(listener);
      created.showModal = () => {
        created.returnValue = returnValue;
        for (const listener of created.listeners) listener();
      };
      elements.set(created.id, created);
      return created;
    })();
    await io.importProjectFile(file);
    assert.equal(state.currentDocument.widthMm, expectedWidth, returnValue);
    assert.match(elements.get("project-correction-list").textContent, /project\.correction\.unitsMm/);
    assert.equal(dialog.returnValue, returnValue);
  }
});
