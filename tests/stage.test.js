import assert from "node:assert/strict";
import test from "node:test";
import { createDocument } from "../src/core/document.js";
import { createStage } from "../src/ui/stage.js";

function makeElement(id = "") {
  const element = {
    id,
    dataset: {},
    attributes: new Map(),
    listeners: new Map(),
    children: [],
    style: {
      properties: new Map(),
      setProperty(name, value) { this.properties.set(name, value); }
    },
    classList: { added: [], add(name) { this.added.push(name); } },
    setAttribute(name, value) { element.attributes.set(name, value); },
    getAttribute(name) { return element.attributes.get(name) ?? null; },
    addEventListener(type, handler) { element.listeners.set(type, handler); },
    replaceChildren() { element.children = []; },
    append(...children) { element.children.push(...children); },
    querySelector: () => element.opposite ?? null,
    querySelectorAll: () => element.squares ?? [],
    click() { element.listeners.get("click")?.(); }
  };
  return element;
}

function setup() {
  const elements = new Map();
  const byId = (id) => {
    if (!elements.has(id)) elements.set(id, makeElement(id));
    return elements.get(id);
  };
  const pattern = byId("artboard-checkerboard-pattern");
  pattern.squares = [makeElement(), makeElement()];
  pattern.opposite = makeElement();
  globalThis.document = { createElementNS: () => makeElement() };
  const rulerCalls = [];
  const state = {
    currentDocument: createDocument({
      widthMm: 180,
      heightMm: 120,
      elements: [{ id: "box", type: "rect", xMm: 10, yMm: 10, widthMm: 20, heightMm: 10 }]
    }),
    selectedIds: ["box"],
    activeTool: "size",
    viewZoom: 1
  };
  const stage = createStage({
    byId,
    get currentDocument() { return state.currentDocument; },
    get selectedIds() { return state.selectedIds; },
    get activeTool() { return state.activeTool; },
    get viewZoom() { return state.viewZoom; },
    stage: { clientWidth: 1000, clientHeight: 700 },
    boardFrame: makeElement("board-frame"),
    objects: makeElement("objects"),
    artboard: {
      clientWidth: 720,
      getScreenCTM: () => ({ a: 4, d: 4, e: 0, f: 0 })
    },
    sizeHandles: byId("size-handles"),
    renderRuler: (...args) => rulerCalls.push(args),
    refreshCachedJobMarkers: () => {},
    rasterPreview: { previewNodeTransforms() {}, previewMatrix() {} },
    SVG_NS: "http://www.w3.org/2000/svg",
    STAGE_ORIGIN: { corner: "top-left", flipX: false, flipY: false }
  });
  return { stage, elements, rulerCalls, state };
}

test("resizeBoard sizes the frame, keeps the ratio and renders both rulers", () => {
  const { stage, rulerCalls } = setup();
  try {
    stage.resizeBoard();
    assert.equal(rulerCalls.length, 2);
    assert.equal(rulerCalls[0][1], 180);
    assert.equal(rulerCalls[1][1], 120);
    assert.equal(rulerCalls[0][5], false);
  } finally { delete globalThis.document; }
});

test("editor grid stays empty until toggled, then draws lines at the ruler step", () => {
  const { stage, elements } = setup();
  try {
    stage.updateEditorGrid();
    assert.equal(elements.get("editor-grid").children.length, 0);
    elements.get("grid-toggle").click();
    assert.equal(elements.get("grid-toggle").attributes.get("aria-pressed"), "true");
    const grid = elements.get("editor-grid");
    assert.ok(grid.children.length > 0);
    assert.equal(grid.dataset.stepMm, "10");
    elements.get("grid-toggle").click();
    assert.equal(elements.get("editor-grid").children.length, 0);
  } finally { delete globalThis.document; }
});

test("snapMoveDelta passes the delta through until the magnet is toggled on", () => {
  const { stage, elements } = setup();
  try {
    const bounds = { left: 9.4, top: 0, right: 19.4, bottom: 10 };
    assert.deepEqual(stage.snapMoveDelta(["box"], bounds, { x: 0.4, y: 0 }), { x: 0.4, y: 0 });
    elements.get("snap-toggle").click();
    const snapped = stage.snapMoveDelta(["box"], bounds, { x: 0.4, y: 0 });
    assert.ok(Math.abs(snapped.x - 0.6) < 1e-9, `expected snap to grid, got ${snapped.x}`);
  } finally { delete globalThis.document; }
});

test("drawSizeHandles draws the box and grips only for size/transform tools", () => {
  const { stage, elements, state } = setup();
  try {
    stage.drawSizeHandles();
    assert.ok(elements.get("size-handles").children.length > 8);
    state.activeTool = "select";
    stage.drawSizeHandles();
    assert.equal(elements.get("size-handles").children.length, 0);
  } finally { delete globalThis.document; }
});
