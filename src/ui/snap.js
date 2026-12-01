// Magnet for the move tool. Boxes and distances are in millimetres.
// Each axis checks the moving box's left/centre/right (or top/centre/bottom) against
// the other objects' edges and centres, plus the nearest grid line, and keeps the closest match.

function axisLines(box, axis) {
  const start = axis === "x" ? box.left : box.top;
  const end = axis === "x" ? box.right : box.bottom;
  return [start, (start + end) / 2, end];
}

function closestAdjustment(movingLines, targetLines, thresholdMm) {
  let best = null;
  for (const moving of movingLines) {
    for (const target of targetLines) {
      const difference = target - moving;
      if (Math.abs(difference) <= thresholdMm && (best === null || Math.abs(difference) < Math.abs(best))) best = difference;
    }
  }
  return best;
}

function gridTargets(movingLines, gridMm) {
  return movingLines.map((line) => Math.round(line / gridMm) * gridMm);
}

// Returns the movement to apply: the requested delta, nudged onto the nearest edge, centre or grid line.
export function snapMove(moving, delta, others, { gridMm = 0, thresholdMm = 2 } = {}) {
  const shifted = {
    left: moving.left + delta.x,
    top: moving.top + delta.y,
    right: moving.right + delta.x,
    bottom: moving.bottom + delta.y
  };
  const result = { x: delta.x, y: delta.y };
  for (const axis of ["x", "y"]) {
    const movingLines = axisLines(shifted, axis);
    const targetLines = others.flatMap((box) => axisLines(box, axis));
    if (gridMm > 0) targetLines.push(...gridTargets(movingLines, gridMm));
    const adjustment = closestAdjustment(movingLines, targetLines, thresholdMm);
    if (adjustment !== null) result[axis] += adjustment;
  }
  return result;
}
