// Stage sizing, rulers, editor grid, snap magnet and selection size handles.
// Document/selection state stays in app.js and arrives through ctx accessors.
import { getSelectionBounds } from "./canvas-controller.js";
import { machineFrame, renderSvg } from "../core/document.js";
import { renderSizeHandles } from "./size-handles.js";
import { snapMove } from "./snap.js";
import { workspaceIntervals } from "./grid-intervals.js";
import { fitTextStageOutlines } from "./stage-outlines.js";

export function createStage(ctx) {
  // Space kept around the drawing for rulers and stage padding.
  const boardReserve = { stageHorizontal: 72, drawingInset: 42, stageVertical: 10 + 24 };
  const SNAP_THRESHOLD_MM = 2;
  let gridEnabled = false;
  function resizeBoard(widthMm = ctx.currentDocument.widthMm, heightMm = ctx.currentDocument.heightMm) {
    const ratio = widthMm / heightMm;
    const availableWidth = Math.max(0, ctx.stage.clientWidth - boardReserve.stageHorizontal);
    const topRulerHeight = 27;
    const availableHeight = Math.max(0, ctx.stage.clientHeight - boardReserve.stageVertical - topRulerHeight);
    const drawingWidth = Math.min(1100, availableWidth - boardReserve.drawingInset, availableHeight * ratio) * ctx.viewZoom;
    ctx.boardFrame.style.width = `${Math.max(0, drawingWidth) + 42}px`;
    ctx.boardFrame.style.setProperty("--doc-ratio", `${widthMm} / ${heightMm}`);
    const matrix = ctx.artboard.getScreenCTM();
    const pixelsPerMm = Math.max(0.01, Math.abs(matrix?.a ?? ctx.artboard.clientWidth / widthMm));
    const frame = machineFrame(ctx.currentDocument);
    ctx.renderRuler(ctx.byId("ruler-x"), widthMm, pixelsPerMm, matrix, false, frame.originMm.xMm !== 0);
    ctx.renderRuler(ctx.byId("ruler-y"), heightMm, pixelsPerMm, matrix, true, frame.originMm.yMm !== 0);
    fitTextStageOutlines(ctx.objects);
    drawSizeHandles();
    updateEditorGrid();
    ctx.refreshCachedJobMarkers();
  }

  function updateEditorGrid() {
    const grid = ctx.byId("editor-grid");
    grid.replaceChildren();
    const { widthMm, heightMm } = ctx.currentDocument;
    const matrix = ctx.artboard.getScreenCTM();
    const pixelsPerMm = Math.max(0.01, Math.abs(matrix?.a ?? ctx.artboard.clientWidth / widthMm));
    const { gridStepMm: stepMm, majorIntervalMm } = workspaceIntervals(pixelsPerMm);
    const pattern = ctx.byId("artboard-checkerboard-pattern");
    pattern.setAttribute("width", String(stepMm * 2));
    pattern.setAttribute("height", String(stepMm * 2));
    for (const square of pattern.querySelectorAll("[data-checkerboard-square]")) {
      square.setAttribute("width", String(stepMm));
      square.setAttribute("height", String(stepMm));
    }
    const oppositeSquare = pattern.querySelector("[data-checkerboard-square='opposite']");
    oppositeSquare.setAttribute("x", String(stepMm));
    oppositeSquare.setAttribute("y", String(stepMm));
    if (!gridEnabled) {
      delete grid.dataset.stepMm;
      return;
    }
    grid.dataset.stepMm = String(stepMm);
    const addLine = (x1, y1, x2, y2, positionMm) => {
      const line = document.createElementNS(ctx.SVG_NS, "line");
      line.setAttribute("x1", String(x1));
      line.setAttribute("y1", String(y1));
      line.setAttribute("x2", String(x2));
      line.setAttribute("y2", String(y2));
      line.classList.add("editor-grid-line");
      if (Math.abs(positionMm / majorIntervalMm - Math.round(positionMm / majorIntervalMm)) < 1e-6) {
        line.classList.add("is-major");
      }
      grid.append(line);
    };
    for (let x = stepMm; x < widthMm; x += stepMm) addLine(x, 0, x, heightMm, x);
    for (let y = stepMm; y < heightMm; y += stepMm) addLine(0, y, widthMm, y, y);
  }

  // Transform and size tools show a box with grab handles around the selection.
  function drawSizeHandles(bounds = null, previewTransform = null) {
    const ids = new Set(ctx.selectedIds);
    const selected = ["size", "transform"].includes(ctx.activeTool) ? ctx.currentDocument.elements.filter((element) => ids.has(element.id)) : [];
    const pixelsPerMm = ctx.artboard.getScreenCTM?.()?.a;
    const element = selected.length === 1 ? selected[0] : null;
    const centerX = element?.type === "text" ? element.xMm : element ? element.xMm + element.widthMm / 2 : 0;
    const centerY = element?.type === "text" ? element.yMm : element ? element.yMm + element.heightMm / 2 : 0;
    const transform = previewTransform ?? {
      rotationDeg: element?.rotationDeg ?? 0,
      skewXDeg: element?.skewXDeg ?? 0,
      skewYDeg: element?.skewYDeg ?? 0,
      centerX,
      centerY
    };
    const transformAttribute = `translate(${transform.dxMm ?? 0} ${transform.dyMm ?? 0}) translate(${transform.centerX ?? centerX} ${transform.centerY ?? centerY}) rotate(${transform.rotationDeg ?? element?.rotationDeg ?? 0}) skewX(${transform.skewXDeg ?? element?.skewXDeg ?? 0}) skewY(${transform.skewYDeg ?? element?.skewYDeg ?? 0}) translate(${- (transform.centerX ?? centerX)} ${- (transform.centerY ?? centerY)})`;
    renderSizeHandles(ctx.sizeHandles, bounds ?? (selected.length ? getSelectionBounds(selected) : null), pixelsPerMm > 0 ? 1 / pixelsPerMm : 1, {
      rotation: ctx.activeTool === "transform" && selected.length === 1,
      transform: selected.length ? transformAttribute : ""
    });
  }

  // Rotate and warp: the node takes the transform the renderer would give the changed object, so the drag stays cheap.
  function previewElementSelection(id, patch) {
    const element = ctx.currentDocument.elements.find((candidate) => candidate.id === id);
    if (!element) return;
    const rendered = new DOMParser().parseFromString(
      renderSvg({ ...ctx.currentDocument, elements: [{ ...element, ...patch }], origin: ctx.STAGE_ORIGIN }),
      "image/svg+xml"
    );
    const transform = rendered.querySelector(`[id="${CSS.escape(id)}"]`)?.getAttribute("transform") ?? "";
    ctx.rasterPreview.previewNodeTransforms([id], () => transform);
  }

  // Size drags move the handles with the preview, so the box follows the pointer without rebuilding the drawing.
  function previewMatrixSelection(ids, matrix, bounds, frameTransform = null) {
    ctx.rasterPreview.previewMatrix(ids, matrix);
    drawSizeHandles(bounds, frameTransform);
  }

  let snapEnabled = false;

  // The magnet uses the same step as the visible grid and rulers.
  function currentGridStepMm() {
    const matrix = ctx.artboard.getScreenCTM();
    const pixelsPerMm = Math.max(0.01, Math.abs(matrix?.a ?? ctx.artboard.clientWidth / ctx.currentDocument.widthMm));
    return workspaceIntervals(pixelsPerMm).gridStepMm;
  }

  function snapMoveDelta(ids, bounds, delta) {
    if (!snapEnabled) return delta;
    const moving = new Set(ids);
    const others = ctx.currentDocument.elements
      .filter((element) => !moving.has(element.id))
      .map((element) => getSelectionBounds([element]));
    return snapMove(bounds, delta, others, { gridMm: currentGridStepMm(), thresholdMm: SNAP_THRESHOLD_MM });
  }

  const snapButton = ctx.byId("snap-toggle");
  snapButton.addEventListener("click", () => {
    snapEnabled = !snapEnabled;
    snapButton.setAttribute("aria-pressed", String(snapEnabled));
  });

  const gridButton = ctx.byId("grid-toggle");

  gridButton.addEventListener("click", () => {
    gridEnabled = !gridEnabled;
    gridButton.setAttribute("aria-pressed", String(gridEnabled));
    updateEditorGrid();
  });

  return { resizeBoard, updateEditorGrid, drawSizeHandles, previewElementSelection, previewMatrixSelection, snapMoveDelta };
}
