import test from "node:test";
import assert from "node:assert/strict";
import { applyStageOutline, fitTextStageOutlines, stageTextOutline, STAGE_DASH_PX, STAGE_OUTLINE_PX } from "../src/ui/stage-outlines.js";
import { createTextOutlinePathData } from "../src/core/text-to-path.js";

function fakeNode(attributes) {
  const map = new Map(Object.entries(attributes));
  return {
    getAttribute: (name) => (map.has(name) ? map.get(name) : null),
    setAttribute: (name, value) => map.set(name, value),
    hasAttribute: (name) => map.has(name),
    attributes: map
  };
}

test("stroked outlines get a fixed screen width and keep their transform", () => {
  const node = fakeNode({ stroke: "#ff0000", "stroke-width": "0.2", "stroke-dasharray": "0.6 0.3", transform: "matrix(2 0 0 1 0 0)" });
  applyStageOutline(node);
  assert.equal(node.getAttribute("vector-effect"), "non-scaling-stroke");
  assert.equal(node.getAttribute("stroke-width"), String(STAGE_OUTLINE_PX));
  assert.equal(node.getAttribute("stroke-dasharray"), STAGE_DASH_PX);
  assert.equal(node.getAttribute("transform"), "matrix(2 0 0 1 0 0)");
});

test("imported paths with their own stroke width also get the fixed outline", () => {
  const imported = fakeNode({ stroke: "#000", "stroke-width": "0.5" });
  applyStageOutline(imported);
  assert.equal(imported.getAttribute("vector-effect"), "non-scaling-stroke");
  assert.equal(imported.getAttribute("stroke-width"), String(STAGE_OUTLINE_PX));
});

test("filled objects without a stroke are left unchanged", () => {
  const filled = fakeNode({ fill: "#000", stroke: "none" });
  applyStageOutline(filled);
  assert.equal(filled.hasAttribute("vector-effect"), false);
});

test("stage text strokes are sized in user units so they stay 1 px on screen", () => {
  const text = fakeNode({ stroke: "#ff0000", "stroke-dasharray": "6 4", "vector-effect": "non-scaling-stroke", "stroke-width": "1" });
  text.getScreenCTM = () => ({ a: 4, b: 0, c: 0, d: 2 });
  const root = { querySelectorAll: (selector) => (selector === "text" ? [text] : []) };
  fitTextStageOutlines(root);
  const scale = Math.sqrt(4 * 2);
  assert.equal(Number(text.getAttribute("stroke-width")), STAGE_OUTLINE_PX / scale);
  assert.equal(text.getAttribute("stroke-dasharray"), `${6 / scale} ${4 / scale}`);
});

function textNodeWithDocument(attributes) {
  const text = fakeNode(attributes);
  text.ownerDocument = { createElementNS: (namespace, name) => ({ ...fakeNode({}), tagName: name }) };
  return text;
}

const label = { id: "label", type: "text", xMm: 10, yMm: 20, text: "Caminho", fontSizeMm: 8, stretchX: 3, layerId: "text", fontFamily: "sans-serif" };

test("stroked text becomes an outline path that keeps the text transform and unstretched geometry", () => {
  const transform = "translate(10 20) scale(3 1) translate(-10 -20)";
  const text = textNodeWithDocument({ id: "label", stroke: "#ff0000", "stroke-width": "0.2", "stroke-dasharray": "0.6 0.3", transform });
  const path = stageTextOutline(text, label);
  assert.equal(path.tagName, "path");
  assert.equal(path.getAttribute("id"), "label");
  assert.equal(path.getAttribute("stroke"), "#ff0000");
  assert.equal(path.getAttribute("stroke-dasharray"), "0.6 0.3");
  assert.equal(path.getAttribute("transform"), transform);
  assert.equal(path.getAttribute("d"), createTextOutlinePathData({ ...label, stretchX: 1 }));
});

test("filled text and fonts without outline data keep the text node", () => {
  assert.equal(stageTextOutline(textNodeWithDocument({ id: "label", fill: "#000", stroke: "none" }), label), null);
  const unknown = { ...label, fontFamily: "Not A Registered Font" };
  assert.equal(stageTextOutline(textNodeWithDocument({ id: "label", stroke: "#000" }), unknown), null);
});

test("text without a stage outline or screen matrix is left alone", () => {
  const plain = fakeNode({ stroke: "none", "stroke-width": "1" });
  plain.getScreenCTM = () => ({ a: 4, b: 0, c: 0, d: 2 });
  const detached = fakeNode({ stroke: "#000", "vector-effect": "non-scaling-stroke", "stroke-width": "1" });
  detached.getScreenCTM = () => null;
  fitTextStageOutlines({ querySelectorAll: () => [plain, detached] });
  assert.equal(plain.getAttribute("stroke-width"), "1");
  assert.equal(detached.getAttribute("stroke-width"), "1");
});
