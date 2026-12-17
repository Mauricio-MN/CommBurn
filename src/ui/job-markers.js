// Job markers overlay: bounds, machine origin/axes and start/end points.
// Planning runs in a worker; this module only presents the reference it
// receives and never changes origin or movement semantics.
import { machineFrame } from "../core/document.js";
import { systemOutlineFontPayload } from "./system-outline-fonts.js";

export function createJobMarkers(ctx) {
  const SVG_NS = "http://www.w3.org/2000/svg";

  let jobMarkersTimer = null;
  let jobMarkersRequest = 0;
  let cachedJobMarkers = null;

  // Planning the job is heavier than drawing, so markers are refreshed shortly after edits settle.
  function renderJobMarkers(documentModel) {
    clearTimeout(jobMarkersTimer);
    jobMarkersTimer = setTimeout(() => drawJobMarkers(documentModel), 120);
  }

  // Redrawing the marker layer can make the browser re-anchor the page; restoring every scroll position keeps the view still.
  function keepScrollPositions(action) {
    const containers = Array.from(document.querySelectorAll("*")).filter((element) => element.scrollTop || element.scrollLeft);
    const { scrollX, scrollY } = window;
    const positions = containers.map((element) => [element, element.scrollLeft, element.scrollTop]);
    action();
    if (window.scrollX !== scrollX || window.scrollY !== scrollY) window.scrollTo(scrollX, scrollY);
    for (const [element, left, top] of positions) {
      element.scrollLeft = left;
      element.scrollTop = top;
    }
  }

  // Rotated or skewed objects cannot be sent to GRBL yet, so only the visual extents and origin are shown.
  function visualReference(documentModel) {
    const objectsLayer = ctx.byId("objects");
    if (!objectsLayer.hasChildNodes()) return null;
    const box = objectsLayer.getBBox();
    if (box.width <= 0 && box.height <= 0) return null;
    const frame = machineFrame(documentModel);
    // Unclamped: objects past the bed edge must still be enclosed by the marker, not cut at the bed.
    return {
      bounds: { minXMm: box.x, minYMm: box.y, maxXMm: box.x + box.width, maxYMm: box.y + box.height },
      origin: frame.originMm,
      xDirection: frame.xDirection,
      yDirection: frame.yDirection,
      start: null,
      end: null
    };
  }

  function drawJobMarkers(documentModel) {
    const request = ++jobMarkersRequest;
    if (!ctx.byId("show-job-markers").checked) {
      cachedJobMarkers = null;
      ctx.byId("job-markers").replaceChildren();
      return;
    }
    cachedJobMarkers = null;
    // Images must be decoded for this document first, or the planner rejects them and the markers lose Start and End.
    ctx.prepareRasters(documentModel)
      .then((rasters) => requestJobReference(documentModel, rasters))
      .then(({ failed, reference }) => {
        if (request !== jobMarkersRequest) return;
        const resolvedReference = failed ? visualReference(documentModel) : reference;
        cachedJobMarkers = { documentModel, reference: resolvedReference };
        keepScrollPositions(() => paintJobMarkers(documentModel, resolvedReference));
      });
  }

  function refreshCachedJobMarkers() {
    if (!cachedJobMarkers || cachedJobMarkers.documentModel !== ctx.currentDocument) return;
    keepScrollPositions(() => paintJobMarkers(cachedJobMarkers.documentModel, cachedJobMarkers.reference));
  }

  let jobReferenceWorker = null;
  let jobReferenceWorkerReady = null;
  let jobReferenceRequest = 0;
  const pendingJobReferences = new Map();
  const systemFontsInWorker = new Set();

  function finishPendingJobReferences(result) {
    for (const [id, done] of pendingJobReferences) {
      pendingJobReferences.delete(id);
      done(result);
    }
  }

  // Planning the job runs in a worker so dropping a large selection does not block the editor.
  function requestJobReference(documentModel, rasters = ctx.currentRasters) {
    if (!jobReferenceWorker) {
      const worker = new Worker(new URL("./job-reference-worker.js", import.meta.url), { type: "module" });
      jobReferenceWorker = worker;
      jobReferenceWorkerReady = new Promise((resolve) => {
        worker.addEventListener("message", function onReady({ data }) {
          if (!data?.ready) return;
          worker.removeEventListener("message", onReady);
          resolve();
        });
      });
      worker.addEventListener("message", ({ data }) => {
        if (data?.ready) return;
        const done = pendingJobReferences.get(data.id);
        if (!done) return;
        pendingJobReferences.delete(data.id);
        done({ failed: Boolean(data.error), reference: data.reference ?? null });
      });
      worker.addEventListener("error", (event) => {
        event.preventDefault();
        worker.terminate();
        jobReferenceWorker = null;
        jobReferenceWorkerReady = null;
        systemFontsInWorker.clear();
        finishPendingJobReferences({ failed: true, reference: null });
      });
    }
    const id = ++jobReferenceRequest;
    const settings = { maxSpindleSpeed: ctx.SIMULATOR_MAX_SPINDLE_SPEED, ...ctx.readJobPlacement(), rasters };
    const systemFonts = systemOutlineFontPayload(documentModel.elements, systemFontsInWorker);
    for (const { fontFamily, fontWeight, fontStyle } of systemFonts) systemFontsInWorker.add(`${fontFamily}|${fontWeight}|${fontStyle}`);
    return new Promise((resolve) => {
      pendingJobReferences.set(id, resolve);
      jobReferenceWorkerReady.then(() => {
        if (pendingJobReferences.has(id)) jobReferenceWorker.postMessage({ id, documentModel, settings, systemFonts });
      });
    });
  }

  function paintJobMarkers(documentModel, reference) {
    const layer = ctx.byId("job-markers");
    layer.replaceChildren();
    layer.style.opacity = "0.7";
    if (!reference) return;
    const matrix = ctx.artboard.getScreenCTM();
    const pixelsPerMm = matrix
      ? Math.max(Math.hypot(matrix.a, matrix.b), Math.hypot(matrix.c, matrix.d))
      : 0;
    if (!(pixelsPerMm > 0)) return;
    const size = 10 / pixelsPerMm;
    const make = (name, attributes, text) => {
      const node = document.createElementNS(SVG_NS, name);
      for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
      if (text) node.textContent = text;
      layer.append(node);
    };
    const label = (point, key, color, dx = 1.2, dy = -1.2) => make("text", {
      x: point.xMm + size * dx, y: point.yMm + size * dy, "font-size": size * 0.9, fill: color, "font-family": "sans-serif"
    }, ctx.i18n.t(key));
    const { origin, start, end, xDirection, yDirection, bounds } = reference;
    make("rect", { x: bounds.minXMm, y: bounds.minYMm, width: Math.max(0, bounds.maxXMm - bounds.minXMm), height: Math.max(0, bounds.maxYMm - bounds.minYMm), fill: "none", stroke: "#8a5a00", "stroke-width": 2, "stroke-dasharray": "6 4", "vector-effect": "non-scaling-stroke", opacity: 0.45 });
    const arrow = (dx, dy, name) => {
      make("line", { x1: origin.xMm, y1: origin.yMm, x2: origin.xMm + dx * size * 2, y2: origin.yMm + dy * size * 2, stroke: "#8a5a00", "stroke-width": size * 0.12 });
      make("text", { x: origin.xMm + dx * size * 2.3, y: origin.yMm + dy * size * 2.3 + size * 0.3, "font-size": size * 0.8, fill: "#8a5a00", "font-family": "sans-serif", "text-anchor": "middle" }, name);
    };
    arrow(xDirection, 0, "X+");
    arrow(0, yDirection, "Y+");
    make("circle", { cx: origin.xMm, cy: origin.yMm, r: size * 0.35, fill: "#fff", stroke: "#8a5a00", "stroke-width": size * 0.12 });
    label(origin, "ui.canvas.markerOrigin", "#8a5a00", 0.6, xDirection === 1 && yDirection === 1 ? -0.6 : 1.4);
    if (start && end) {
      make("line", { x1: origin.xMm, y1: origin.yMm, x2: start.xMm, y2: start.yMm, stroke: "#8a5a00", "stroke-width": size * 0.05, "stroke-dasharray": `${size * 0.3} ${size * 0.3}`, opacity: 0.5 });
      make("circle", { cx: start.xMm, cy: start.yMm, r: size * 0.3, fill: "#1f9d55", stroke: "#fff", "stroke-width": size * 0.12 });
      label(start, "ui.canvas.markerStart", "#1f9d55");
      make("rect", { x: end.xMm - size * 0.28, y: end.yMm - size * 0.28, width: size * 0.56, height: size * 0.56, fill: "#d64545", stroke: "#fff", "stroke-width": size * 0.12 });
      label(end, "ui.canvas.markerEnd", "#d64545", 1.0, 1.8);
    }
  }

  // The origin only decides machine coordinates; the STAGE always shows the drawing the same way up.
  const STAGE_ORIGIN = { corner: "top-left", flipX: false, flipY: false };

  return { SVG_NS, renderJobMarkers, keepScrollPositions, visualReference, drawJobMarkers, refreshCachedJobMarkers, paintJobMarkers, STAGE_ORIGIN };
}
