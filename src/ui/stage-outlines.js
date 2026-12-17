import { createTextOutlinePathData } from "../core/text-to-path.js";

// Stage-only outlines: layer-coloured strokes keep a fixed screen width, so stretching or skewing
// never thickens or thins them. Exports and G-code still use the millimetre geometry.
export const STAGE_OUTLINE_PX = 1;
export const STAGE_DASH_PX = "6 4";
const SVG_NS = "http://www.w3.org/2000/svg";
const OUTLINE_ATTRIBUTES = ["id", "fill", "stroke", "stroke-width", "stroke-dasharray", "transform"];

// Stroked text becomes a path with the same transform: browsers ignore vector-effect on <text>, but honour it on paths.
// The glyph geometry is unstretched because the transform already carries the stretch.
export function stageTextOutline(textNode, element) {
  const stroke = textNode.getAttribute("stroke");
  if (!element || element.type !== "text" || !stroke || stroke === "none") return null;
  let pathData;
  try {
    pathData = createTextOutlinePathData({ ...element, stretchX: 1 });
  } catch {
    // Fonts without outline data keep the text node and its compensated stroke.
    return null;
  }
  if (!pathData) return null;
  const path = textNode.ownerDocument.createElementNS(SVG_NS, "path");
  for (const name of OUTLINE_ATTRIBUTES) {
    if (textNode.hasAttribute(name)) path.setAttribute(name, textNode.getAttribute(name));
  }
  path.setAttribute("d", pathData);
  return path;
}

export function applyStageOutline(node) {
  const stroke = node.getAttribute("stroke");
  if (!stroke || stroke === "none") return;
  node.setAttribute("vector-effect", "non-scaling-stroke");
  node.setAttribute("stroke-width", String(STAGE_OUTLINE_PX));
  if (node.hasAttribute("stroke-dasharray")) node.setAttribute("stroke-dasharray", STAGE_DASH_PX);
}

// Browsers ignore vector-effect on <text>, so text strokes are sized in user units from the on-screen scale.
export function fitTextStageOutlines(root) {
  for (const node of root.querySelectorAll("text")) {
    if (node.getAttribute("vector-effect") !== "non-scaling-stroke") continue;
    const matrix = node.getScreenCTM?.();
    if (!matrix) continue;
    const scale = Math.sqrt(Math.hypot(matrix.a, matrix.b) * Math.hypot(matrix.c, matrix.d));
    if (!(scale > 0)) continue;
    node.setAttribute("stroke-width", String(STAGE_OUTLINE_PX / scale));
    if (node.hasAttribute("stroke-dasharray")) {
      node.setAttribute("stroke-dasharray", STAGE_DASH_PX.split(" ").map((value) => String(Number(value) / scale)).join(" "));
    }
  }
}
