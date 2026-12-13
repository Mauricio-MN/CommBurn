import assert from "node:assert/strict";
import test from "node:test";
import { createDocument } from "../src/core/document.js";
import { createJobMarkers } from "../src/ui/job-markers.js";

function makeNode() {
  return {
    attributes: new Map(),
    textContent: "",
    setAttribute(name, value) { this.attributes.set(name, value); }
  };
}

function setup() {
  const elements = new Map();
  const byId = (id) => {
    if (!elements.has(id)) {
      elements.set(id, {
        id,
        checked: true,
        style: {},
        children: [],
        replaceChildren(...children) { this.children = children; },
        append(node) { this.children.push(node); },
        hasChildNodes: () => false,
        getBBox: () => ({ x: 0, y: 0, width: 0, height: 0 })
      });
    }
    return elements.get(id);
  };
  globalThis.document = {
    createElementNS: () => makeNode(),
    querySelectorAll: () => []
  };
  globalThis.window = { scrollX: 0, scrollY: 0, scrollTo() {} };
  const state = {
    currentDocument: createDocument({ widthMm: 180, heightMm: 120 }),
    currentRasters: {}
  };
  const module = createJobMarkers({
    byId,
    i18n: { t: (key) => key },
    artboard: { getScreenCTM: () => ({ a: 4, b: 0, c: 0, d: 4 }) },
    get currentDocument() { return state.currentDocument; },
    get currentRasters() { return state.currentRasters; },
    SIMULATOR_MAX_SPINDLE_SPEED: 1000,
    prepareRasters: async () => ({}),
    readJobPlacement: () => ({ startMode: "absolute" })
  });
  return { module, state, elements, byId };
}

function teardown() {
  delete globalThis.document;
  delete globalThis.window;
}

test("paintJobMarkers draws bounds, axes, origin, start and end", () => {
  const { module, state, byId } = setup();
  try {
    module.paintJobMarkers(state.currentDocument, {
      bounds: { minXMm: 10, minYMm: 10, maxXMm: 60, maxYMm: 40 },
      origin: { xMm: 0, yMm: 0 },
      xDirection: 1,
      yDirection: 1,
      start: { xMm: 10, yMm: 10 },
      end: { xMm: 60, yMm: 40 }
    });
    const labels = byId("job-markers").children.map((node) => node.textContent).filter(Boolean);
    assert.ok(labels.includes("X+"));
    assert.ok(labels.includes("Y+"));
    assert.ok(labels.includes("ui.canvas.markerOrigin"));
    assert.ok(labels.includes("ui.canvas.markerStart"));
    assert.ok(labels.includes("ui.canvas.markerEnd"));
    assert.equal(byId("job-markers").style.opacity, "0.7");
  } finally { teardown(); }
});

test("paintJobMarkers with no reference only clears the layer", () => {
  const { module, state, byId } = setup();
  try {
    byId("job-markers").children = [makeNode()];
    module.paintJobMarkers(state.currentDocument, null);
    assert.equal(byId("job-markers").children.length, 0);
  } finally { teardown(); }
});

test("drawJobMarkers clears markers when the toggle is off", () => {
  const { module, state, byId } = setup();
  try {
    byId("show-job-markers").checked = false;
    byId("job-markers").children = [makeNode()];
    module.drawJobMarkers(state.currentDocument);
    assert.equal(byId("job-markers").children.length, 0);
  } finally { teardown(); }
});

test("visualReference returns null for an empty drawing", () => {
  const { module, state } = setup();
  try {
    assert.equal(module.visualReference(state.currentDocument), null);
  } finally { teardown(); }
});
