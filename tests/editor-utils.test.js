import assert from "node:assert/strict";
import test from "node:test";
import { createEditorUtils } from "../src/ui/editor-utils.js";

function makeUtils(overrides = {}) {
  return createEditorUtils({
    i18n: {
      t: (key) => key,
      formatError: (error) => `formatted:${error.code}`
    },
    projectNameInput: { value: "  Trabalho: laser/2026. " },
    showNotice: () => {},
    ...overrides
  });
}

test("normalizeFontFamily falls back to sans-serif for blank input", () => {
  const { normalizeFontFamily } = makeUtils();
  assert.equal(normalizeFontFamily(""), "sans-serif");
  assert.equal(normalizeFontFamily(null), "sans-serif");
  assert.equal(normalizeFontFamily("  Arial  "), "Arial");
});

test("formatRulerValue rounds to the decimals implied by the interval", () => {
  const { formatRulerValue } = makeUtils();
  assert.equal(formatRulerValue(1.234, 0.1), 1.2);
  assert.equal(formatRulerValue(0.1234, 0.01), 0.12);
  assert.equal(formatRulerValue(10, 10), 10);
  assert.equal(formatRulerValue(2.5, 1), 3);
});

test("numberFrom returns the parsed value and throws a coded error below the minimum", () => {
  const { numberFrom, FieldValidationError } = makeUtils();
  const input = {
    value: "2.5",
    min: "",
    max: "",
    dataset: {},
    focus() {},
    closest: () => null,
    getAttribute: () => null,
    setAttribute() {},
    removeAttribute() {},
    setCustomValidity() {}
  };
  globalThis.document = {
    createElement: () => ({ setAttribute() {}, className: "", id: "", textContent: "" })
  };
  try {
    assert.equal(numberFrom(input, "Width", 0), 2.5);
    input.value = "-1";
    assert.throws(
      () => numberFrom(input, "Width", 0),
      (error) => error instanceof FieldValidationError && error.code === "ui.validation.minimum"
    );
  } finally {
    delete globalThis.document;
  }
});

test("formatError prefers coded and known messages", () => {
  const { formatError } = makeUtils();
  assert.equal(formatError(new Error("Request body is too large")), "ui.machine.requestTooLarge");
  assert.equal(formatError({ code: "grbl.x", message: "raw" }), "formatted:grbl.x");
  assert.equal(formatError(new Error("boom")), "boom");
  assert.equal(formatError("plain"), "plain");
});

test("getProjectFilename sanitizes the project name", () => {
  const { getProjectFilename } = makeUtils();
  assert.equal(getProjectFilename("svg"), "Trabalho- laser-2026.svg");
  const blank = makeUtils({ projectNameInput: { value: "   " } });
  assert.equal(blank.getProjectFilename("commburn.json"), "Trabalho sem título.commburn.json");
});

test("imageBlobFromDataUri decodes supported images and rejects others", async () => {
  const { imageBlobFromDataUri } = makeUtils();
  const blob = imageBlobFromDataUri(`data:image/png;base64,${Buffer.from("abc").toString("base64")}`);
  assert.equal(blob.type, "image/png");
  assert.equal(await blob.text(), "abc");
  assert.throws(() => imageBlobFromDataUri("data:image/gif;base64,AAAA"), TypeError);
  assert.throws(() => imageBlobFromDataUri("not-a-data-uri"), TypeError);
});

test("renderRuler labels machine coordinates counting back from the far edge", () => {
  const marks = [];
  globalThis.document = {
    createElement: () => ({
      className: "",
      textContent: "",
      style: {},
      children: [],
      append(child) { this.children.push(child); }
    })
  };
  try {
    const { renderRuler } = makeUtils();
    const container = {
      dataset: {},
      replaceChildren() { marks.length = 0; },
      getBoundingClientRect: () => ({ left: 0, top: 0 }),
      append(mark) { marks.push(mark); }
    };
    renderRuler(container, 20, 4, { a: 4, d: 4, e: 0, f: 0 }, false, true);
    const labels = marks.flatMap((mark) => mark.children.map((child) => child.textContent));
    assert.equal(labels[0], "20");
    assert.equal(labels.at(-1), "0 mm");
    assert.ok(marks.some((mark) => mark.className.includes("is-end")));
  } finally {
    delete globalThis.document;
  }
});
