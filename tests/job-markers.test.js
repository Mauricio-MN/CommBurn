import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createDocument } from "../src/core/document.js";
import { createJobMarkers } from "../src/ui/job-markers.js";
import { prepareSystemOutlineFonts } from "../src/ui/system-outline-fonts.js";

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

test("the job bounds frame keeps a readable fixed screen width at any zoom", () => {
  const { module, state, byId } = setup();
  try {
    module.paintJobMarkers(state.currentDocument, {
      bounds: { minXMm: 10, minYMm: 10, maxXMm: 60, maxYMm: 40 },
      origin: { xMm: 0, yMm: 0 },
      xDirection: 1,
      yDirection: 1,
      start: null,
      end: null
    });
    const frame = byId("job-markers").children.find((node) => node.attributes.get("stroke-dasharray") !== undefined);
    assert.equal(frame.attributes.get("vector-effect"), "non-scaling-stroke");
    assert.equal(frame.attributes.get("stroke-width"), 2);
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

test("job markers send each system font to the reference worker once", async () => {
  const fontBytes = await readFile(new URL("../src/core/fonts/DejaVuSans.woff", import.meta.url));
  await prepareSystemOutlineFonts([{ type: "text", fontFamily: "Marker Sans" }], {
    queryLocalFonts: async () => [{ family: "Marker Sans", style: "Regular", blob: async () => new Blob([fontBytes]) }]
  });
  const messages = [];
  globalThis.Worker = class {
    constructor() {
      this.listeners = [];
      queueMicrotask(() => this.emit({ ready: true }));
    }
    addEventListener(type, listener) { if (type === "message") this.listeners.push(listener); }
    removeEventListener(type, listener) { this.listeners = this.listeners.filter((item) => item !== listener); }
    postMessage(message) {
      messages.push(message);
      queueMicrotask(() => this.emit({ id: message.id, reference: null }));
    }
    terminate() {}
    emit(data) { for (const listener of this.listeners) listener({ data }); }
  };
  const { module } = setup();
  const documentModel = createDocument({
    widthMm: 180,
    heightMm: 120,
    layers: [{ id: "layer", locked: false }],
    elements: [{ id: "label", type: "text", layerId: "layer", xMm: 10, yMm: 20, text: "Ação", fontSizeMm: 8, fontFamily: "Marker Sans" }]
  });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  try {
    module.drawJobMarkers(documentModel);
    await settle();
    module.drawJobMarkers(documentModel);
    await settle();
    assert.deepEqual(messages[0].systemFonts.map(({ fontFamily }) => fontFamily), ["Marker Sans"]);
    assert.deepEqual(messages[1].systemFonts, []);
  } finally {
    delete globalThis.Worker;
    teardown();
  }
});

test("visualReference encloses objects that run past the bed instead of clamping them", () => {
  const { module, state, byId } = setup();
  try {
    const objects = byId("objects");
    objects.hasChildNodes = () => true;
    objects.getBBox = () => ({ x: 10, y: 12, width: 105, height: 30 });
    const reference = module.visualReference(state.currentDocument);
    assert.deepEqual(reference.bounds, { minXMm: 10, minYMm: 12, maxXMm: 115, maxYMm: 42 });
  } finally { teardown(); }
});
