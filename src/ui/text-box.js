import { getTextOutlineBounds, hasOutlineFont, hasSystemOutlineFont } from "../core/text-to-path.js";

// Fonts without outline data are measured with the canvas, the only place their metrics can be read.
const LINE_SPACING = 1.2;
const MEASURE_PX = 1000;
const GENERIC_FAMILIES = new Set(["sans-serif", "serif", "monospace"]);
let sharedContext;

function defaultContext() {
  if (sharedContext === undefined) {
    sharedContext = globalThis.document?.createElement("canvas").getContext("2d") ?? null;
  }
  return sharedContext;
}

function canvasFont(element) {
  const family = element.fontFamily.includes(",") || GENERIC_FAMILIES.has(element.fontFamily)
    ? element.fontFamily
    : `"${element.fontFamily.replaceAll('"', "")}"`;
  const style = element.fontStyle === "italic" ? "italic" : "normal";
  const weight = element.fontWeight === "bold" ? "bold" : "normal";
  return `${style} ${weight} ${MEASURE_PX}px ${family}`;
}

// Font-size square used when the text cannot be measured or has no visible glyphs.
function fontSizeSquare(element) {
  return {
    left: element.xMm,
    top: element.yMm - element.fontSizeMm,
    right: element.xMm + element.fontSizeMm * (element.stretchX ?? 1),
    bottom: element.yMm
  };
}

// Outline extent is what gets cut and drawn on stage, so it wins over the browser's own face.
function outlineBox(element) {
  const family = element.fontFamily ?? "sans-serif";
  if (!hasOutlineFont(family) && !hasSystemOutlineFont(family, element.fontWeight, element.fontStyle)) return null;
  try {
    return getTextOutlineBounds(element);
  } catch {
    return null;
  }
}

// Millimetre box {left, top, right, bottom} around the glyphs of every line of a text element.
export function getTextBox(element, context = defaultContext()) {
  const outline = outlineBox(element);
  if (outline) return outline;
  if (!context) return fontSizeSquare(element);
  context.font = canvasFont(element);
  const scale = element.fontSizeMm / MEASURE_PX;
  const horizontalScale = scale * (element.stretchX ?? 1);
  const box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  element.text.replace(/\r\n?/g, "\n").split("\n").forEach((line, index) => {
    if (!line) return;
    const metrics = context.measureText(line);
    const baseline = element.yMm + index * element.fontSizeMm * LINE_SPACING;
    box.left = Math.min(box.left, element.xMm - metrics.actualBoundingBoxLeft * horizontalScale);
    box.right = Math.max(box.right, element.xMm + metrics.actualBoundingBoxRight * horizontalScale);
    box.top = Math.min(box.top, baseline - metrics.actualBoundingBoxAscent * scale);
    box.bottom = Math.max(box.bottom, baseline + metrics.actualBoundingBoxDescent * scale);
  });
  return Number.isFinite(box.left) ? box : fontSizeSquare(element);
}
