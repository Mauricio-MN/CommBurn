import test from "node:test";
import assert from "node:assert/strict";
import { createDocument, renderSvg } from "../src/core/document.js";
import { pathAspectRatio, restoreProportionPatch, restoreTextProportionPatch } from "../src/core/aspect.js";

test("a path reports the proportions of its own geometry", () => {
  assert.equal(pathAspectRatio("M0 0 L20 0 L20 10 L0 10 Z"), 2);
  assert.equal(pathAspectRatio("M5 5 L15 5 L15 35 L5 35 Z"), 1 / 3);
  assert.equal(pathAspectRatio("M0 0 L10 0"), null);
});

test("restoring proportions keeps the width and recomputes the height", () => {
  assert.deepEqual(restoreProportionPatch({ id: "p", widthMm: 30, heightMm: 99 }, 2), { heightMm: 15 });
  for (const ratio of [null, 0, NaN, Infinity]) {
    assert.throws(() => restoreProportionPatch({ id: "p", widthMm: 30 }, ratio), RangeError);
  }
});

test("resetting text proportion keeps the edited text, size, and position", () => {
  const base = createDocument({
    widthMm: 180,
    heightMm: 120,
    elements: [{ id: "t", type: "text", xMm: 10, yMm: 20, text: "Antes", fontSizeMm: 8, stretchX: 3 }]
  });
  const edited = createDocument({ ...base, elements: base.elements.map((element) => ({ ...element, text: "Depois" })) });
  const reset = createDocument({ ...edited, elements: edited.elements.map((element) => ({ ...element, ...restoreTextProportionPatch() })) });
  const expected = createDocument({ ...base, elements: [{ ...base.elements[0], text: "Depois", stretchX: 1 }] });

  assert.deepEqual(restoreTextProportionPatch(), { stretchX: 1 });
  assert.deepEqual(reset.elements, expected.elements);
  assert.equal(reset.elements[0].fontSizeMm, 8);
  assert.equal(renderSvg(reset), renderSvg(expected));
});

test("text edited after a reset keeps the natural proportion", () => {
  const reset = createDocument({
    widthMm: 180,
    heightMm: 120,
    elements: [{ id: "t", type: "text", xMm: 10, yMm: 20, text: "A", fontSizeMm: 8, ...restoreTextProportionPatch() }]
  });
  const retyped = createDocument({ ...reset, elements: reset.elements.map((element) => ({ ...element, text: "Texto longo" })) });

  assert.equal(retyped.elements[0].stretchX, 1);
  assert.equal(retyped.elements[0].text, "Texto longo");
});
