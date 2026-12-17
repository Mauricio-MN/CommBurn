import assert from "node:assert/strict";
import test from "node:test";
import { createDocument } from "../src/core/document.js";
import { createPreview } from "../src/ui/preview.js";

function makeElement(id = "") {
  return {
    id,
    value: "",
    textContent: "",
    disabled: false,
    dataset: {},
    children: [],
    classList: {
      added: [],
      add(name) { this.added.push(name); },
      remove() {},
      toggle() {}
    },
    setAttribute(name, value) { this.attributes ??= new Map(); this.attributes.set(name, value); },
    replaceChildren(...children) { this.children = children; },
    querySelector: () => null,
    querySelectorAll: () => [],
    append() {},
    prepend() {}
  };
}

function setup() {
  const elements = new Map();
  const byId = (id) => {
    if (!elements.has(id)) elements.set(id, makeElement(id));
    return elements.get(id);
  };
  const clipRect = makeElement();
  const clipPath = { ...makeElement(), querySelector: () => clipRect };
  const artboard = {
    ...makeElement("artboard"),
    querySelector: (selector) => selector === "#artboard-object-clip" ? clipPath : null
  };
  globalThis.document = {
    createElementNS: () => makeElement(),
    importNode: (node) => node
  };
  globalThis.DOMParser = class {
    parseFromString() {
      return { querySelector: () => null, querySelectorAll: () => [] };
    }
  };
  const calls = { resizeBoard: [], renderJobMarkers: 0, renderLayers: 0, updateMachineControls: 0, drawSizeHandles: 0 };
  const state = {
    currentDocument: createDocument({ widthMm: 180, heightMm: 120 }),
    selectedId: null,
    selectedIds: [],
    activeTool: "select",
    missingFontElementIds: new Set(["stale"]),
    movedNodesNeedTransformRefresh: true,
    noticeTimer: undefined
  };
  const preview = createPreview({
    byId,
    i18n: { t: (key, values) => values ? `${key}:${JSON.stringify(values)}` : key },
    get currentDocument() { return state.currentDocument; },
    set currentDocument(value) { state.currentDocument = value; },
    get selectedId() { return state.selectedId; },
    get selectedIds() { return state.selectedIds; },
    get activeTool() { return state.activeTool; },
    get missingFontElementIds() { return state.missingFontElementIds; },
    set missingFontElementIds(value) { state.missingFontElementIds = value; },
    set movedNodesNeedTransformRefresh(value) { state.movedNodesNeedTransformRefresh = value; },
    get noticeTimer() { return state.noticeTimer; },
    set noticeTimer(value) { state.noticeTimer = value; },
    notice: byId("notice"),
    noticeLog: byId("notice-log-text"),
    selectionStatus: byId("selection-status"),
    removeButton: byId("remove-selection"),
    artboard,
    objects: byId("objects"),
    rasterPreview: { reset() {}, showSelection: async () => {} },
    readDocument: () => state.currentDocument,
    resizeBoard: (...args) => calls.resizeBoard.push(args),
    renderLayers: () => { calls.renderLayers += 1; },
    updateMachineControls: () => { calls.updateMachineControls += 1; },
    renderJobMarkers: () => { calls.renderJobMarkers += 1; },
    drawSizeHandles: () => { calls.drawSizeHandles += 1; },
    formatError: (error) => `formatted:${error.message}`,
    FieldValidationError: class FieldValidationError extends RangeError {},
    SVG_NS: "http://www.w3.org/2000/svg",
    STAGE_ORIGIN: { corner: "top-left", flipX: false, flipY: false }
  });
  return { preview, state, elements, calls, clipRect };
}

function teardown() {
  delete globalThis.document;
  delete globalThis.DOMParser;
}

test("showNotice writes the message to the notice and the log", () => {
  const { preview, elements } = setup();
  try {
    preview.showNotice("hello");
    assert.equal(elements.get("notice").textContent, "hello");
    assert.equal(elements.get("notice-log-text").value, "hello");
    assert.ok(elements.get("notice").classList.added.includes("visible"));
    preview.showNotice(new Error("boom"));
    assert.equal(elements.get("notice").textContent, "formatted:boom");
  } finally { teardown(); }
});

test("renderSelectionStatus reports none, one and many", () => {
  const { preview, state, elements } = setup();
  try {
    preview.renderSelectionStatus();
    assert.equal(elements.get("selection-status").textContent, "ui.canvas.noSelection");
    state.selectedIds = ["a"];
    state.selectedId = "a";
    preview.renderSelectionStatus();
    assert.match(elements.get("selection-status").textContent, /selectionOne/);
    state.selectedIds = ["a", "b"];
    preview.renderSelectionStatus();
    assert.match(elements.get("selection-status").textContent, /selectionCount/);
  } finally { teardown(); }
});

test("renderPreview sizes the artboard, clears stale font state and refreshes markers", () => {
  const { preview, state, elements, calls, clipRect } = setup();
  try {
    preview.renderPreview();
    assert.deepEqual(calls.resizeBoard, [[180, 120]]);
    assert.equal(elements.get("canvas-size").textContent, "180 × 120 mm");
    assert.equal(state.missingFontElementIds.size, 0);
    assert.equal(state.movedNodesNeedTransformRefresh, false);
    assert.equal(calls.renderJobMarkers, 1);
    // Size handles follow the re-rendered glyph box, e.g. after a font change.
    assert.equal(calls.drawSizeHandles, 1);
    assert.equal(clipRect.attributes.get("width"), "180");
  } finally { teardown(); }
});
