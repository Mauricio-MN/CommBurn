// Picks metric intervals from the zoom level so the grid, rulers and magnet share one step.

export function niceMetricInterval(pixelsPerMm, minimumPixels, maximumMm = Infinity) {
  for (let exponent = -6; exponent <= 6; exponent += 1) {
    const scale = 10 ** exponent;
    for (const factor of [1, 2, 5]) {
      const interval = factor * scale;
      if (interval <= maximumMm && interval * pixelsPerMm >= minimumPixels) return interval;
    }
  }
  return maximumMm;
}

export function workspaceIntervals(pixelsPerMm) {
  const gridStepMm = niceMetricInterval(pixelsPerMm, 28);
  const majorStepCount = niceMetricInterval(gridStepMm * pixelsPerMm, 60);
  return {
    gridStepMm,
    majorIntervalMm: gridStepMm * majorStepCount
  };
}
