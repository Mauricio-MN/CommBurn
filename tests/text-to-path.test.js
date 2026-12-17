import test from "node:test";
import assert from "node:assert/strict";
import { createTextOutlinePathData, hasOutlineFont } from "../src/core/text-to-path.js";
import { SVGPathData } from "../node_modules/svg-pathdata/dist/SVGPathData.js";

test("only bundled families can become laser outlines", () => {
  assert.equal(hasOutlineFont("sans-serif"), true);
  assert.equal(hasOutlineFont('"CommBurn Mono"'), true);
  assert.equal(hasOutlineFont("Courier New"), false);
  assert.equal(hasOutlineFont("Arial, sans-serif"), false);
});

test("OpenType text conversion creates filled vector outlines for each editor font family", () => {
  for (const fontFamily of ["sans-serif", "serif", "monospace"]) {
    const pathData = createTextOutlinePathData({
      xMm: 10,
      yMm: 20,
      text: "AB",
      fontFamily,
      fontSizeMm: 30
    });
    const outline = new SVGPathData(pathData).toAbs();
    assert.ok(pathData.length > 0, `${fontFamily} should create an outline`);
    assert.ok(outline.commands.some(({ type }) => type === SVGPathData.QUAD_TO || type === SVGPathData.CURVE_TO));
    assert.ok(outline.commands.some(({ type }) => type === SVGPathData.CLOSE_PATH));
  }
});

test("horizontal text stretch scales the outline about its anchor and keeps its height", () => {
  const base = { xMm: 10, yMm: 20, text: "AB", fontFamily: "sans-serif", fontSizeMm: 10 };
  const plain = new SVGPathData(createTextOutlinePathData(base)).getBounds();
  const stretched = new SVGPathData(createTextOutlinePathData({ ...base, stretchX: 2 })).getBounds();

  assert.equal(createTextOutlinePathData({ ...base, stretchX: 1 }), createTextOutlinePathData(base));
  assert.ok(Math.abs((stretched.maxX - base.xMm) - 2 * (plain.maxX - base.xMm)) < 1e-4);
  assert.ok(Math.abs((base.xMm - stretched.minX) - 2 * (base.xMm - plain.minX)) < 1e-4);
  assert.ok(Math.abs(stretched.maxY - plain.maxY) < 1e-4);
  assert.ok(Math.abs(stretched.minY - plain.minY) < 1e-4);
});

test("OpenType text conversion supports Portuguese accents, spaces, and line breaks", () => {
  const pathData = createTextOutlinePathData({
    xMm: 0,
    yMm: 30,
    text: "Ação\nOlá",
    fontFamily: "sans-serif",
    fontSizeMm: 8
  });
  const path = new SVGPathData(pathData);
  const bounds = path.getBounds();

  assert.ok(path.commands.length > 20);
  assert.ok(bounds.maxY > 30);
  assert.ok(bounds.minY < 25);
  assert.ok(path.commands.filter(({ type }) => type === SVGPathData.MOVE_TO).length > 8);
});

test("OpenType text conversion rejects characters without a glyph instead of dropping them", () => {
  assert.throws(
    () => createTextOutlinePathData({ xMm: 0, yMm: 0, text: "日本", fontSizeMm: 8 }),
    (error) => error.code === "grbl.unsupportedTextGlyph"
  );
});

test("text outlines apply kerning between glyph pairs in faces that define it", () => {
  const boundsOf = (text, fontFamily) => new SVGPathData(createTextOutlinePathData({
    xMm: 0, yMm: 0, text, fontFamily, fontSizeMm: 10
  })).getBounds();
  // DejaVu Serif kerns "VA" by -139 font units: at 10mm the pair ends
  // 0.679mm earlier than the unkerned advance sum (maxX 14.541mm).
  const kerned = boundsOf("VA", "serif");
  assert.ok(Math.abs(kerned.maxX - 13.862) < 0.01, `expected kerned VA to end near 13.862mm, got ${kerned.maxX}`);
  // DejaVu Sans defines no kerning pairs for opentype.js, so it is unchanged.
  const unkerned = boundsOf("VA", "sans-serif");
  assert.ok(Math.abs(unkerned.maxX - 13.599) < 0.01, `expected sans VA to end near 13.599mm, got ${unkerned.maxX}`);
});

test("G-code text outlines use the bold and italic faces instead of regular glyphs", () => {
  const base = { xMm: 0, yMm: 0, text: "Ag", fontSizeMm: 8, fontFamily: "serif" };
  const regular = createTextOutlinePathData({ ...base, fontWeight: "normal", fontStyle: "normal" });
  const bold = createTextOutlinePathData({ ...base, fontWeight: "bold" });
  const italic = createTextOutlinePathData({ ...base, fontStyle: "italic" });
  const both = createTextOutlinePathData({ ...base, fontWeight: "bold", fontStyle: "italic" });
  assert.equal(new Set([regular, bold, italic, both]).size, 4);
  assert.ok(both.length > 0);
});
