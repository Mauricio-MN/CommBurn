// Machine preview and simulation presentation: path drawing, playback
// canvas, progress and timeline. This module only presents a plan it is
// given; planning, origin and movement semantics stay in the core/app.
import { createMachinePlayback, createMachineTrack, formatOperationTimeEstimates, getMachinePlaybackSegments, groupMachinePreviewPaths, locateMachinePosition } from "./machine-preview.js";
import { createPresentationSimulationDocument } from "./presentation.js";
import { estimateJobTime } from "../machine/job-time.js";
import { planGrblJob, planToDocumentSpace } from "../core/document.js";

export function createMachineSimulationView(ctx) {
  function updateMachinePreviewStats(plan) {
    const stats = plan.stats;
    ctx.byId("machine-preview-stats").textContent =
      `${stats.workPathCount} trajetórias de trabalho · ${stats.rapidMoveCount} saltos rápidos · `
      + `${stats.workDistanceMm.toFixed(1)} mm de trabalho · ${stats.travelDistanceMm.toFixed(1)} mm de deslocamento conhecido`;
    ctx.byId("machine-preview-time").textContent =
      formatOperationTimeEstimates(estimateJobTime(plan, ctx.controllerMotionSettings), ctx.i18n.t.bind(ctx.i18n));
    ctx.byId("machine-preview-code").textContent = plan.gcode;
  }

  function drawMachinePreview(machinePlan, documentModel = ctx.readDocument()) {
    const plan = planToDocumentSpace(documentModel, machinePlan);
    const svg = ctx.byId("machine-path-preview");
    svg.setAttribute("viewBox", `0 0 ${documentModel.widthMm} ${documentModel.heightMm}`);
    svg.style.aspectRatio = `${documentModel.widthMm} / ${documentModel.heightMm}`;
    svg.replaceChildren();
    const layersById = new Map(documentModel.layers.map((layer) => [layer.id, layer]));
    const rasterPaths = plan.paths.filter((path) => path.segmentPowerFractions);
    const intensityBuckets = new Map();
    for (const rasterPath of rasterPaths) {
      const layer = layersById.get(rasterPath.layerId);
      rasterPath.segmentPowerFractions.forEach((fraction, index) => {
        if (fraction <= 0) return;
        const key = `${layer.id}|${fraction}`;
        if (!intensityBuckets.has(key)) intensityBuckets.set(key, { layer, fraction, d: [] });
        const [a, b] = [rasterPath.points[index], rasterPath.points[index + 1]];
        intensityBuckets.get(key).d.push(`M${a.xMm} ${a.yMm}L${b.xMm} ${b.yMm}`);
      });
    }
    for (const { layer, fraction, d } of intensityBuckets.values()) {
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", d.join(""));
      path.setAttribute("fill", "none");
      path.setAttribute("stroke", layer.color);
      path.setAttribute("stroke-opacity", String(Math.max(0.05, fraction)));
      path.setAttribute("stroke-width", String(Math.max(0.05, layer.fillSpacingMm)));
      const title = document.createElementNS("http://www.w3.org/2000/svg", "title");
      title.textContent = `Intensidade do laser: ${Math.round(fraction * 100)}% · ${layer.name}`;
      path.append(title);
      svg.append(path);
    }
    for (const plannedPath of groupMachinePreviewPaths(plan.paths.filter((path) => !path.segmentPowerFractions))) {
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", plannedPath.pathData);
      path.setAttribute("fill", "none");
      path.setAttribute("stroke", plannedPath.kind === "travel" ? "#8994a4" : layersById.get(plannedPath.layerId).color);
      path.setAttribute("stroke-width", plannedPath.kind === "travel" ? "0.35" : "0.6");
      path.setAttribute("vector-effect", "non-scaling-stroke");
      if (plannedPath.kind === "travel") path.setAttribute("stroke-dasharray", "3 2");
      const title = document.createElementNS("http://www.w3.org/2000/svg", "title");
      title.textContent = plannedPath.kind === "travel"
        ? "Deslocamento rápido entre trajetórias; laser desligado"
        : `Trajetórias de trabalho · ${layersById.get(plannedPath.layerId).name}`;
      path.append(title);
      svg.append(path);
    }
    updateMachinePreviewStats(machinePlan);
  }

  function machineSimulationCanvasDimensions() {
    const visual = ctx.byId("machine-simulation-visual");
    const rect = visual.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const pixelRatio = window.devicePixelRatio || 1;
    return {
      width: rect.width,
      height: rect.height,
      pixelRatio,
      pixelWidth: Math.max(1, Math.round(rect.width * pixelRatio)),
      pixelHeight: Math.max(1, Math.round(rect.height * pixelRatio))
    };
  }

  function prepareMachineSimulationCanvases() {
    const dimensions = machineSimulationCanvasDimensions();
    if (!dimensions) return false;
    const resized = !ctx.machineSimulationCanvasSize
      || dimensions.pixelWidth !== ctx.machineSimulationCanvasSize.pixelWidth
      || dimensions.pixelHeight !== ctx.machineSimulationCanvasSize.pixelHeight;
    if (!resized) return true;

    ctx.machineSimulationCanvasSize = dimensions;
    for (const id of ["machine-simulation-plan", "machine-simulation-playback"]) {
      const canvas = ctx.byId(id);
      canvas.width = dimensions.pixelWidth;
      canvas.height = dimensions.pixelHeight;
    }
    drawMachineSimulationPlan();
    ctx.machineSimulationCompletedLines = 0;
    return true;
  }

  function setupMachineSimulationContext(canvas, { clear = true } = {}) {
    const context = canvas.getContext("2d");
    if (!context) throw new Error("O navegador não disponibilizou o canvas da simulação visual.");
    const dimensions = ctx.machineSimulationCanvasSize;
    context.setTransform(dimensions.pixelRatio, 0, 0, dimensions.pixelRatio, 0, 0);
    if (clear) context.clearRect(0, 0, dimensions.width, dimensions.height);
    const documentModel = ctx.machineSimulationDocument;
    const scale = Math.min(
      (dimensions.width - 24) / documentModel.widthMm,
      (dimensions.height - 24) / documentModel.heightMm
    );
    const offsetX = (dimensions.width - documentModel.widthMm * scale) / 2;
    const offsetY = (dimensions.height - documentModel.heightMm * scale) / 2;
    context.save();
    context.translate(offsetX, offsetY);
    context.scale(scale, scale);
    context.lineCap = "round";
    context.lineJoin = "round";
    return { context, scale };
  }

  function drawMachineSimulationPlan() {
    const canvas = ctx.byId("machine-simulation-plan");
    const { context, scale } = setupMachineSimulationContext(canvas);
    const { widthMm, heightMm } = ctx.machineSimulationDocument;
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, widthMm, heightMm);
    context.beginPath();
    context.strokeStyle = "#cbd5e1";
    context.lineWidth = 0.6 / scale;
    context.rect(0, 0, widthMm, heightMm);
    context.stroke();

    context.beginPath();
    context.strokeStyle = "#b8c4d4";
    context.lineWidth = 0.55 / scale;
    context.setLineDash([]);
    for (const path of ctx.machineSimulationPlan.paths) {
      if (path.kind !== "work") continue;
      context.moveTo(path.points[0].xMm, path.points[0].yMm);
      for (const point of path.points.slice(1)) context.lineTo(point.xMm, point.yMm);
    }
    context.stroke();

    context.beginPath();
    context.strokeStyle = "#8793a3";
    context.lineWidth = 0.4 / scale;
    context.setLineDash([3 / scale, 2 / scale]);
    for (const path of ctx.machineSimulationPlan.paths) {
      if (path.kind !== "travel") continue;
      context.moveTo(path.points[0].xMm, path.points[0].yMm);
      for (const point of path.points.slice(1)) context.lineTo(point.xMm, point.yMm);
    }
    context.stroke();
    context.setLineDash([]);
    context.restore();
  }

  function drawMachineSimulationSegments(segments) {
    if (segments.length === 0) return;
    const canvas = ctx.byId("machine-simulation-playback");
    const { context, scale } = setupMachineSimulationContext(canvas, { clear: false });
    const layersById = new Map(ctx.machineSimulationDocument.layers.map((layer) => [layer.id, layer]));
    for (const kind of ["work", "travel"]) {
      const grouped = new Map();
      for (const segment of segments) {
        if (segment.kind !== kind) continue;
        if (segment.fraction === 0) continue;
        const color = kind === "travel" ? "#626f80" : layersById.get(segment.layerId).color;
        const key = segment.fraction === undefined ? color : `${color}|${segment.fraction}|${layersById.get(segment.layerId).fillSpacingMm}`;
        if (!grouped.has(key)) grouped.set(key, []);
        grouped.get(key).push(segment);
      }
      for (const [key, paths] of grouped) {
        const [color, fraction, spacing] = key.split("|");
        context.beginPath();
        context.strokeStyle = color;
        context.globalAlpha = fraction === undefined ? 1 : Math.max(0.05, Number(fraction));
        context.lineWidth = fraction === undefined ? (kind === "work" ? 1.4 : 0.9) / scale : Math.max(0.05, Number(spacing));
        context.setLineDash(kind === "travel" ? [3 / scale, 2 / scale] : []);
        for (const path of paths) {
          context.moveTo(path.points[0].xMm, path.points[0].yMm);
          context.lineTo(path.points.at(-1).xMm, path.points.at(-1).yMm);
        }
        context.stroke();
        context.globalAlpha = 1;
      }
    }
    context.setLineDash([]);
    context.restore();
  }

  // Draws the playback layer up to a line. Rewinding clears the layer and redraws from the start.
  function drawMachineSimulationTo(target) {
    const lines = Math.max(0, Math.min(target, ctx.machineSimulationTotal));
    if (lines < ctx.machineSimulationCompletedLines) {
      ctx.byId("machine-simulation-playback").width = ctx.machineSimulationCanvasSize.pixelWidth;
      ctx.byId("machine-simulation-playback").height = ctx.machineSimulationCanvasSize.pixelHeight;
      ctx.machineSimulationCompletedLines = 0;
    }
    const segments = getMachinePlaybackSegments(
      ctx.machineSimulationPlayback,
      ctx.machineSimulationCompletedLines,
      lines
    );
    drawMachineSimulationSegments(segments);
    ctx.machineSimulationCompletedLines = lines;
  }

  // Live job progress: the view follows it unless the operator is reviewing earlier commands.
  // Acknowledged lines run ahead of motion, so when the head position is known the drawing stops at the head.
  function renderMachineSimulationProgress(completed, total, state, position = null) {
    if (!ctx.machineSimulationPlan) return;
    ctx.machineSimulationTotal = Math.max(0, total);
    ctx.machineSimulationState = state;
    ctx.machineSimulationLiveLines = Math.max(0, Math.min(completed, ctx.machineSimulationTotal));
    if (position && state !== "complete" && ctx.machineSimulationTrack.length > 0) {
      const match = locateMachinePosition(ctx.machineSimulationTrack, position, ctx.machineSimulationCursor);
      if (match) {
        ctx.machineSimulationCursor = match.index;
        ctx.machineSimulationMatchedLine = Math.max(ctx.machineSimulationMatchedLine, match.line);
      }
      ctx.machineSimulationLiveLines = Math.min(ctx.machineSimulationLiveLines, ctx.machineSimulationMatchedLine);
    }
    const previousLines = ctx.machineSimulationCompletedLines;
    if (!prepareMachineSimulationCanvases()) return;
    if (ctx.machineSimulationFollowing) drawMachineSimulationTo(ctx.machineSimulationLiveLines);
    else if (ctx.machineSimulationCompletedLines !== previousLines) drawMachineSimulationTo(previousLines);
    renderMachineSimulationView();
  }

  function renderMachineSimulationView() {
    const completedLines = Math.floor(ctx.machineSimulationCompletedLines);
    const percent = ctx.machineSimulationTotal > 0 ? Math.floor(completedLines / ctx.machineSimulationTotal * 100) : 0;
    const progress = ctx.byId("machine-simulation-progress");
    progress.max = Math.max(1, ctx.machineSimulationTotal);
    progress.value = completedLines;
    const scrub = ctx.byId("machine-timeline-scrub");
    scrub.max = String(Math.max(1, ctx.machineSimulationTotal));
    scrub.value = String(completedLines);
    ctx.byId("machine-timeline-live").hidden = !ctx.machineSimulationLive || ctx.machineSimulationFollowing;
    let statusKey;
    if (ctx.machineSimulationLive && !ctx.machineSimulationFollowing) {
      statusKey = "ui.dialogs.reviewStatus";
    } else if (ctx.machineSimulationState === "paused") {
      statusKey = "ui.dialogs.pausedStatus";
    } else if (!ctx.machineSimulationSimulated) {
      statusKey = "ui.dialogs.jobProgressStatus";
    } else if (ctx.machineSimulationState === "complete") {
      statusKey = "ui.dialogs.simulationCompleteStatus";
    } else if (ctx.machineSimulationState === "stopped") {
      statusKey = "ui.dialogs.simulationStoppedStatus";
    } else {
      statusKey = "ui.dialogs.simulationProgressStatus";
    }
    ctx.byId("machine-simulation-status").textContent = ctx.i18n.t(statusKey, {
      completed: completedLines,
      total: ctx.machineSimulationTotal,
      percent,
      live: Math.floor(ctx.machineSimulationLiveLines)
    });
  }

  function showMachineSimulation(machinePlan, documentModel, totalLines, { live = false, simulated = true } = {}) {
    const plan = planToDocumentSpace(documentModel, machinePlan);
    ctx.machineSimulationPlan = plan;
    ctx.machineSimulationDocument = documentModel;
    ctx.machineSimulationPlayback = createMachinePlayback(plan).entries;
    // Relative jobs are anchored to the head, not to the controller's work-coordinate zero.
    ctx.machineSimulationTrack = machinePlan.gcode.split(/\r?\n/).includes("G91") ? [] : createMachineTrack(machinePlan);
    ctx.machineSimulationCursor = 0;
    ctx.machineSimulationMatchedLine = 0;
    ctx.machineSimulationCompletedLines = 0;
    ctx.machineSimulationCanvasSize = null;
    ctx.machineSimulationLive = live;
    ctx.machineSimulationSimulated = simulated;
    ctx.machineSimulationFollowing = true;
    const dialog = ctx.byId("machine-preview-dialog");
    ctx.byId("machine-preview-title").textContent = ctx.i18n.t(simulated ? "ui.dialogs.machineSimulationTitle" : "ui.dialogs.machineJobTitle");
    ctx.byId("machine-preview-description").textContent = ctx.i18n.t(simulated ? "ui.dialogs.machineSimulationDescription" : "ui.dialogs.machineJobDescription");
    ctx.byId("machine-simulation-panel").hidden = false;
    ctx.byId("machine-timeline").hidden = !live;
    ctx.byId("machine-simulation-job-controls").hidden = !live;
    stopTimelinePlayback();
    ctx.byId("machine-path-preview").toggleAttribute("hidden", true);
    updateMachinePreviewStats(machinePlan);
    if (!dialog.open) dialog.showModal();
    renderMachineSimulationProgress(0, totalLines, "running");
  }

  let timelineTimer = null;
  const TIMELINE_PLAYBACK_MS = 6000;

  function stopTimelinePlayback() {
    clearInterval(timelineTimer);
    timelineTimer = null;
    ctx.byId("machine-timeline-play").textContent = ctx.i18n.t("ui.dialogs.timelinePlay");
  }

  function setTimelinePosition(value) {
    if (!prepareMachineSimulationCanvases()) return;
    ctx.machineSimulationFollowing = false;
    drawMachineSimulationTo(value);
    renderMachineSimulationView();
  }

  function toggleTimelinePlayback() {
    if (timelineTimer) return stopTimelinePlayback();
    const scrub = ctx.byId("machine-timeline-scrub");
    const total = Number(scrub.max);
    let startLine = Number(scrub.value);
    if (startLine >= total) {
      startLine = 0;
      setTimelinePosition(0);
    }
    const timing = createMachinePlayback(ctx.machineSimulationPlan).timing;
    // The whole job plays in a fixed time; feed only changes how long each part of the path takes within it.
    const startFraction = timing.totalSeconds > 0 ? timing.secondsAtLine(startLine) / timing.totalSeconds : 0;
    const startedAt = performance.now();
    ctx.byId("machine-timeline-play").textContent = ctx.i18n.t("ui.dialogs.timelinePause");
    timelineTimer = setInterval(() => {
      const progress = Math.min(1, startFraction + (performance.now() - startedAt) / TIMELINE_PLAYBACK_MS);
      const next = progress >= 1 ? total : Math.min(total, timing.lineAtSeconds(progress * timing.totalSeconds));
      setTimelinePosition(next);
      if (next >= total) stopTimelinePlayback();
    }, 25);
  }

  function showTimelinePreview(plan, documentModel) {
    const total = createMachinePlayback(plan).totalLines;
    showMachineSimulation(plan, documentModel, total);
    const scrub = ctx.byId("machine-timeline-scrub");
    scrub.max = String(Math.max(1, total));
    ctx.byId("machine-timeline").hidden = false;
    ctx.byId("machine-preview-title").textContent = ctx.i18n.t("ui.dialogs.machinePreview");
    ctx.byId("machine-preview-description").textContent = ctx.i18n.t("ui.dialogs.machinePreviewDescription");
    stopTimelinePlayback();
    setTimelinePosition(total);
  }

  async function showMachinePreview() {
    if (ctx.machineBusy) {
      if (!ctx.machineSimulationLive || !ctx.machineSimulationPlan) {
        ctx.showNotice(ctx.i18n.t("ui.machine.liveViewUnavailable"));
        return;
      }
      const dialog = ctx.byId("machine-preview-dialog");
      if (!dialog.open) dialog.showModal();
      const previousLines = ctx.machineSimulationCompletedLines;
      if (prepareMachineSimulationCanvases()) {
        drawMachineSimulationTo(ctx.machineSimulationFollowing ? ctx.machineSimulationLiveLines : previousLines);
        renderMachineSimulationView();
      }
      return;
    }
    try {
      await ctx.prepareRasters();
      const referenceDocument = ctx.readDocument();
      const documentModel = ctx.presentationActive
        ? createPresentationSimulationDocument(referenceDocument)
        : referenceDocument;
      const plan = ctx.presentationActive
        ? planGrblJob(documentModel, { maxSpindleSpeed: ctx.SIMULATOR_MAX_SPINDLE_SPEED })
        : ctx.createMachinePlan({ allowDefaultSmax: true, documentModel });
      drawMachinePreview(plan, documentModel);
      if (!ctx.presentationActive) {
        showTimelinePreview(plan, documentModel);
        return;
      }
      ctx.byId("machine-timeline").hidden = true;
      ctx.byId("machine-preview-title").textContent = ctx.i18n.t("ui.dialogs.machinePreview");
      ctx.byId("machine-preview-description").textContent = ctx.i18n.t("ui.dialogs.machinePreviewDescription");
      ctx.byId("machine-simulation-panel").hidden = true;
      ctx.byId("machine-path-preview").toggleAttribute("hidden", false);
      ctx.byId("machine-preview-dialog").showModal();
    } catch (error) {
      ctx.showNotice(error instanceof ctx.FieldValidationError
        ? error
        : ctx.i18n.t("ui.dialogs.machinePreviewFailure", { error: ctx.formatError(error) }));
    }
  }


  ctx.byId("machine-timeline-play").addEventListener("click", toggleTimelinePlayback);
  ctx.byId("machine-timeline-scrub").addEventListener("input", (event) => {
    stopTimelinePlayback();
    setTimelinePosition(Number(event.target.value));
  });
  ctx.byId("machine-preview-dialog").addEventListener("close", stopTimelinePlayback);
  ctx.byId("machine-timeline-live").addEventListener("click", () => {
    stopTimelinePlayback();
    ctx.machineSimulationFollowing = true;
    if (!prepareMachineSimulationCanvases()) return;
    drawMachineSimulationTo(ctx.machineSimulationLiveLines);
    renderMachineSimulationView();
  });

  return { updateMachinePreviewStats, prepareMachineSimulationCanvases, drawMachineSimulationTo, renderMachineSimulationProgress, renderMachineSimulationView, showMachineSimulation, stopTimelinePlayback, setTimelinePosition, toggleTimelinePlayback, showMachinePreview };
}
