import assert from "node:assert/strict";
import test from "node:test";
import { getTextOutlineBounds } from "../src/core/text-to-path.js";
import { getTextBox } from "../src/ui/text-box.js";
import { scaleElementPatch } from "../src/ui/size-handles.js";

// Every glyph is 0.5 em wide, 0.8 em above and 0.2 em below the baseline.
function fakeContext() {
  return {
    font: "",
    measureText(line) {
      return {
        actualBoundingBoxLeft: 0,
        actualBoundingBoxRight: line.length * 500,
        actualBoundingBoxAscent: 800,
        actualBoundingBoxDescent: 200
      };
    }
  };
}

const text = (overrides) => ({
  id: "t", type: "text", xMm: 10, yMm: 30, text: "ab", fontSizeMm: 10,
  fontFamily: "Test Sans", fontWeight: "normal", fontStyle: "normal", ...overrides
});

test("text box is the measured glyph extent, not the font-size square", () => {
  assert.deepEqual(getTextBox(text({}), fakeContext()), { left: 10, top: 22, right: 20, bottom: 32 });
});

test("multi-line text stacks lines 1.2 font sizes apart", () => {
  const box = getTextBox(text({ text: "ab\nc" }), fakeContext());
  assert.deepEqual(box, { left: 10, top: 22, right: 20, bottom: 44 });
});

test("text box falls back to the font-size square without a canvas", () => {
  assert.deepEqual(getTextBox(text({}), null), { left: 10, top: 20, right: 20, bottom: 30 });
});

test("the canvas font names the family and style used by the SVG text", () => {
  const context = fakeContext();
  getTextBox(text({ fontFamily: "Courier New", fontWeight: "bold", fontStyle: "italic" }), context);
  assert.equal(context.font, 'italic bold 1000px "Courier New"');
});

test("scaling text keeps the measured box in place", () => {
  const element = text({});
  const box = getTextBox(element, fakeContext());
  const bounds = { left: box.left, top: box.top, right: box.left + 20, bottom: box.top + 20 };
  const patch = scaleElementPatch(element, box, bounds, 2, 2);
  assert.equal(patch.fontSizeMm, 20);
  assert.deepEqual(getTextBox({ ...element, ...patch }, fakeContext()), { left: 10, top: 22, right: 30, bottom: 42 });
});

test("horizontal stretch widens the measured box without changing its height", () => {
  const box = getTextBox(text({ stretchX: 2 }), fakeContext());
  assert.deepEqual(box, { left: 10, top: 22, right: 30, bottom: 32 });
});

test("bundled fonts use the glyph outline extent the laser cuts, not the browser font", () => {
  const element = text({ fontFamily: "sans-serif", text: "agrgewsef", fontSizeMm: 8 });
  const context = fakeContext();
  const box = getTextBox(element, context);
  assert.deepEqual(box, getTextOutlineBounds(element));
  assert.equal(context.font, "");
});

test("outline extent covers the stretched glyphs", () => {
  const element = text({ fontFamily: "serif", text: "agrgewsef", fontSizeMm: 8 });
  const plain = getTextBox(element, fakeContext());
  const stretched = getTextBox({ ...element, stretchX: 2 }, fakeContext());
  assert.ok(Math.abs((stretched.right - element.xMm) - 2 * (plain.right - element.xMm)) < 1e-6);
});
