import assert from "node:assert/strict";
import test from "node:test";
import { createDocument } from "../src/core/document.js";
import { createImageVectorizer } from "../src/ui/image-vectorizer.js";

const PNG_1X1 = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=";

function setup() {
  const elements = new Map();
  const byId = (id) => {
    if (!elements.has(id)) {
      elements.set(id, {
        id,
        value: "",
        disabled: false,
        textContent: "",
        dataset: {},
        style: {},
        replaceChildren() {},
        append() {},
        showModal() {},
        close() {},
        addEventListener() {},
        setAttribute() {},
        querySelectorAll: () => []
      });
    }
    return elements.get(id);
  };
  byId("image-vector-colors").value = "8";
  byId("image-vector-pathomit").value = "4";
  byId("image-vector-line-tolerance").value = "1";
  byId("image-vector-curve-tolerance").value = "1";
  byId("image-vector-border-mode").value = "none";
  byId("image-vector-border-width").value = "0.2";
  const calls = { notices: [] };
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
        heightMm: 25,
        imageDataUri: PNG_1X1,
        preserveAspectRatio: "none"
      }]
    }),
    selectedId: "img",
    selectedIds: ["img"],
    activeLayerId: null,
    imageVectorSourceId: null,
    imageVectorResult: null,
    imageVectorColors: new Set(),
    imageVectorPreviewSequence: 0,
    imageTraceCancellation: null
  };
  state.activeLayerId = state.currentDocument.layers[0].id;
  const ctx = {
    byId,
    i18n: { t: (key) => key },
    numberFrom: (input) => Number(input.value),
    readDocument: () => state.currentDocument,
    syncInspector() {},
    renderPreview() {},
    commitHistory() {},
    showNotice: (message) => calls.notices.push(message),
    createLayerRecord: () => ({ id: "layer-new" })
  };
  for (const name of Object.keys(state)) {
    Object.defineProperty(ctx, name, {
      get() { return state[name]; },
      set(value) { state[name] = value; }
    });
  }
  return { module: createImageVectorizer(ctx), state, elements, calls };
}

test("imageConversionOptions reads trace controls and keeps element geometry", () => {
  const { module, state } = setup();
  const options = module.imageConversionOptions(state.currentDocument.elements[0]);
  assert.equal(options.widthMm, 50);
  assert.equal(options.traceOptions.numberofcolors, 8);
  assert.equal(options.traceOptions.pathomit, 4);
  assert.match(options.idPrefix, /^vector-/);
});

test("imageVectorStyleOptions disables stroke width when border is none", () => {
  const { module, elements } = setup();
  assert.deepEqual(module.imageVectorStyleOptions(), {
    fillColorMode: "layer",
    strokeColorMode: "none",
    strokeWidthMm: 0
  });
  elements.get("image-vector-border-mode").value = "layer";
  assert.equal(module.imageVectorStyleOptions().strokeWidthMm, 0.2);
  module.syncImageVectorStyleControls();
  assert.equal(elements.get("image-vector-border-width").disabled, false);
});

test("cancelImageTracePreview invokes the registered cancellation", () => {
  const { module, state } = setup();
  let cancelled = false;
  state.imageTraceCancellation = () => { cancelled = true; };
  module.cancelImageTracePreview();
  assert.equal(cancelled, true);
});

test("applyImageVectorization without a preview reports through notice", () => {
  const { module, calls } = setup();
  module.applyImageVectorization();
  assert.equal(calls.notices.length, 1);
  assert.match(String(calls.notices[0].message ?? calls.notices[0]), /prévia vetorial/);
});

test("openImageVectorizer requires a selected raster image", () => {
  const { module, state, calls } = setup();
  state.selectedId = null;
  module.openImageVectorizer();
  assert.equal(calls.notices.length, 1);
});
