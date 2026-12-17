// Selection box with grab handles for the size tool: four corners and four edge midpoints, like
// consolidated editors. Each handle is a position on the box (0, 0.5 or 1 per axis).
export const SIZE_HANDLES = Object.freeze({
  nw: { x: 0, y: 0 }, n: { x: 0.5, y: 0 }, ne: { x: 1, y: 0 }, e: { x: 1, y: 0.5 },
  se: { x: 1, y: 1 }, s: { x: 0.5, y: 1 }, sw: { x: 0, y: 1 }, w: { x: 0, y: 0.5 }
});

const MIN_SIZE_MM = 0.1;
const GRIP_PX = 9;
// Transparent touch target around each grip; keeps the drawn handle small but easy to hit with a finger.
const HIT_PX = 44;
const SVG_NS = "http://www.w3.org/2000/svg";

export function isCornerHandle(handle) {
  return handle.length === 2;
}

// Position 0 keeps the far side, 1 keeps the near side; 0.5 is the midline, which a proportional resize grows about.
function placeAxis(first, last, position, size, centred) {
  if (position === 0) return { first: last - size, last };
  if (position === 1) return { first, last: first + size };
  if (!centred) return { first, last };
  const middle = (first + last) / 2;
  return { first: middle - size / 2, last: middle + size / 2 };
}

// Bounds are { left, top, right, bottom } in mm. The side opposite the dragged handle stays fixed.
// Edge handles stretch one axis. Corner handles stretch both axes. With `proportional` set, the
// box keeps its proportions: corners follow the larger change, and edges scale both axes about the
// midline of the axis they do not drag. Sizes never fall below 0.1 mm (the box does not flip), and
// an axis that starts with zero size is left alone. Returns the new bounds and each axis scale.
export function resizeBounds(start, handle, point, { proportional = false } = {}) {
  const spec = SIZE_HANDLES[handle];
  if (!spec) throw new RangeError(`Alça de tamanho desconhecida: ${handle}`);
  const width = start.right - start.left;
  const height = start.bottom - start.top;
  const keepsRatio = proportional && width > 0 && height > 0;
  let newWidth = width;
  let newHeight = height;
  if (spec.x !== 0.5 && width > 0) {
    newWidth = Math.max(MIN_SIZE_MM, spec.x === 1 ? point.x - start.left : start.right - point.x);
  }
  if (spec.y !== 0.5 && height > 0) {
    newHeight = Math.max(MIN_SIZE_MM, spec.y === 1 ? point.y - start.top : start.bottom - point.y);
  }
  if (keepsRatio) {
    const ratios = [MIN_SIZE_MM / width, MIN_SIZE_MM / height];
    if (isCornerHandle(handle)) ratios.push(newWidth / width, newHeight / height);
    else if (spec.x === 0.5) ratios.push(newHeight / height);
    else ratios.push(newWidth / width);
    const scale = Math.max(...ratios);
    newWidth = width * scale;
    newHeight = height * scale;
  }
  const horizontal = placeAxis(start.left, start.right, spec.x, newWidth, keepsRatio);
  const vertical = placeAxis(start.top, start.bottom, spec.y, newHeight, keepsRatio);
  const bounds = { left: horizontal.first, right: horizontal.last, top: vertical.first, bottom: vertical.last };
  return {
    bounds,
    sx: width > 0 ? (bounds.right - bounds.left) / width : 1,
    sy: height > 0 ? (bounds.bottom - bounds.top) / height : 1
  };
}
// Patch that moves one element along with the selection box. Text keeps its anchor offset from the
// box corner, scaled per axis: the vertical scale sets the font size (height and line spacing), and
// the horizontal scale changes the glyph stretch, so a side handle stretches text without resizing it
// vertically. Raster images are stretched to the new box (preserveAspectRatio "none").
export function scaleElementPatch(element, start, bounds, sx, sy) {
  if (element.type === "text") {
    return {
      xMm: bounds.left + (element.xMm - start.left) * sx,
      yMm: bounds.top + (element.yMm - start.top) * sy,
      fontSizeMm: element.fontSizeMm * sy,
      stretchX: (element.stretchX ?? 1) * sx / sy
    };
  }
  const patch = {
    xMm: bounds.left + (element.xMm - start.left) * sx,
    yMm: bounds.top + (element.yMm - start.top) * sy,
    widthMm: element.widthMm * sx,
    heightMm: element.heightMm * sy
  };
  if (element.type === "image") patch.preserveAspectRatio = "none";
  return patch;
}

// Sizes are in screen pixels, so `mmPerPixel` converts them to the drawing's millimetres at the current zoom.
export function renderSizeHandles(group, bounds, mmPerPixel = 1, { rotation = false, transform = "" } = {}) {
  group.replaceChildren();
  group.setAttribute("transform", transform);
  if (!bounds) return;
  const make = (className, attributes) => {
    const node = document.createElementNS(SVG_NS, "rect");
    node.setAttribute("class", className);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
    return node;
  };
  const width = bounds.right - bounds.left;
  const height = bounds.bottom - bounds.top;
  const grip = GRIP_PX * mmPerPixel;
  const hit = HIT_PX * mmPerPixel;
  const handleBox = (className, handle, spec, size) => make(className, {
    x: bounds.left + width * spec.x - size / 2,
    y: bounds.top + height * spec.y - size / 2,
    width: size,
    height: size,
    "data-size-handle": handle
  });
  const nodes = [make("size-box", { x: bounds.left, y: bounds.top, width, height })];
  const entries = Object.entries(SIZE_HANDLES);
  // Corner targets come last so they win where an edge target overlaps them.
  const hitOrder = [...entries.filter(([handle]) => !isCornerHandle(handle)), ...entries.filter(([handle]) => isCornerHandle(handle))];
  for (const [handle, spec] of hitOrder) nodes.push(handleBox("size-grip-hit", handle, spec, hit));
  for (const [handle, spec] of entries) nodes.push(handleBox("size-grip", handle, spec, grip));
  if (rotation) {
    const centerX = bounds.left + width / 2;
    const rotationY = bounds.top - 24 * mmPerPixel;
    const stem = document.createElementNS(SVG_NS, "line");
    stem.setAttribute("class", "rotate-stem");
    stem.setAttribute("x1", String(centerX));
    stem.setAttribute("y1", String(bounds.top));
    stem.setAttribute("x2", String(centerX));
    stem.setAttribute("y2", String(rotationY));
    const handle = document.createElementNS(SVG_NS, "circle");
    handle.setAttribute("class", "rotate-grip");
    handle.setAttribute("cx", String(centerX));
    handle.setAttribute("cy", String(rotationY));
    handle.setAttribute("r", String(5 * mmPerPixel));
    handle.setAttribute("data-rotate-handle", "");
    const hitArea = document.createElementNS(SVG_NS, "circle");
    hitArea.setAttribute("class", "rotate-hit");
    hitArea.setAttribute("cx", String(centerX));
    hitArea.setAttribute("cy", String(rotationY));
    hitArea.setAttribute("r", String(HIT_PX / 2 * mmPerPixel));
    hitArea.setAttribute("data-rotate-handle", "");
    nodes.push(stem, hitArea, handle);
  }
  group.append(...nodes);
}
