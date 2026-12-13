import assert from "node:assert/strict";
import test from "node:test";
import { createDocument } from "../src/core/document.js";
import { createImageEditor } from "../src/ui/image-editor.js";

function setup() {
  const elements = new Map();
  const byId = (id) => {
    if (!elements.has(id)) {
      elements.set(id, {
        id,
        value: "",
        disabled: false,
        textContent: "",
        showModal() {},
        close() {},
        addEventListener() {}
      });
    }
    return elements.get(id);
  };
  const state = {
    currentDocument: createDocument({ widthMm: 180, heightMm: 120 }),
    selectedId: null,
    selectedIds: [],
    activeLayerId: null,
    nextId: 1,
    rasterImageEditor: null,
    pendingImageEdit: null
  };
  state.activeLayerId = state.currentDocument.layers[0].id;
  const editorInstances = [];
  class FakeRasterImageEditor {
    constructor(options) {
      this.options = options;
      this.state = { source: { width: 960, height: 480 } };
      editorInstances.push(this);
    }
    async fromBlob() {}
    async toBlob() { return new Blob(["png"], { type: "image/png" }); }
  }
  const ctx = {
    byId,
    i18n: { t: (key) => key },
    RasterImageEditor: FakeRasterImageEditor,
    readDocument: () => state.currentDocument,
    numberFrom: (input) => Number(input.value),
    imageBlobFromDataUri: () => new Blob(["x"]),
    blobToDataUri: async () => "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=",
    syncInspector() {},
    renderPreview() {},
    commitHistory() {},
    showNotice() {},
    addLayer() {}
  };
  for (const name of Object.keys(state)) {
    Object.defineProperty(ctx, name, {
      get() { return state[name]; },
      set(value) { state[name] = value; }
    });
  }
  return { module: createImageEditor(ctx), state, elements, editorInstances };
}

test("openImageEditor rejects oversized and non-image files", async () => {
  const { module } = setup();
  await assert.rejects(
    () => module.openImageEditor({ name: "big.png", size: 26 * 1024 * 1024, type: "image/png" }),
    RangeError
  );
  await assert.rejects(
    () => module.openImageEditor({ name: "doc.pdf", size: 10, type: "application/pdf" }),
    TypeError
  );
});

test("openImageEditor without a file requires a selected raster image", async () => {
  const { module } = setup();
  await assert.rejects(() => module.openImageEditor(), /Selecione uma imagem raster/);
});

test("importing an image sizes it at 96 dpi fitted to the table", async () => {
  const { module, state, elements, editorInstances } = setup();
  const file = new Blob(["png"], { type: "image/png" });
  file.name = "foto.png";
  await module.openImageEditor(file);
  assert.equal(editorInstances.length, 1);
  assert.equal(editorInstances[0].options.locale, "pt-BR");
  // 960px at 96dpi = 254mm, fitted to the 180mm table width.
  assert.equal(Number(elements.get("image-import-width").value), 180);
  assert.equal(Number(elements.get("image-import-height").value), 90);
  assert.equal(state.pendingImageEdit.mode, "import");
});

test("applyImageEdit embeds the edited image stretched to its box", async () => {
  const { module, state, elements } = setup();
  const file = new Blob(["png"], { type: "image/png" });
  file.name = "foto.png";
  await module.openImageEditor(file);
  globalThis.createImageBitmap = async () => ({ width: 960, height: 480, close() {} });
  try {
    await module.applyImageEdit();
  } finally {
    delete globalThis.createImageBitmap;
  }
  const [element] = state.currentDocument.elements;
  assert.equal(element.type, "image");
  assert.equal(element.preserveAspectRatio, "none");
  assert.equal(element.widthMm, 180);
  assert.deepEqual(state.selectedIds, [element.id]);
  assert.equal(elements.get("apply-image-edit").disabled, false);
});

test("layerAcceptsImages follows the raster layer rule", () => {
  const { module, state } = setup();
  const layer = state.currentDocument.layers[0];
  assert.equal(module.layerAcceptsImages(layer), true);
});
