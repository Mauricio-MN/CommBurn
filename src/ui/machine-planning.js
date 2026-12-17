// Job planning: S max resolution, raster decoding for image layers,
// placement settings (start mode/anchor, work coordinate system), plan
// creation and G-code export. Planning semantics live in core/document;
// this module only gathers the current UI settings exactly as before.
import { jobStartSettings, planGrblJob } from "../core/document.js";
import { prepareSystemOutlineFonts } from "./system-outline-fonts.js";

export function createMachinePlanning(ctx) {
  function machineMaxSpindleSpeed(allowDefaultSmax = false) {
    const inputValue = Number(ctx.byId("machine-smax").value);
    if (Number.isFinite(inputValue) && inputValue > 0) return inputValue;
    if (allowDefaultSmax) return ctx.SIMULATOR_MAX_SPINDLE_SPEED;
    return ctx.numberFrom(ctx.byId("machine-smax"), "Velocidade máxima S", Number.MIN_VALUE);
  }

  const rasterCache = new Map();

  async function decodeImageGray(element, spacingMm) {
    const widthPx = Math.max(1, Math.min(2000, Math.round(element.widthMm / spacingMm)));
    const heightPx = Math.max(1, Math.min(2000, Math.round(element.heightMm / spacingMm)));
    const key = `${element.id}|${element.imageDataUri.length}|${widthPx}x${heightPx}`;
    if (rasterCache.has(key)) return { key, raster: rasterCache.get(key) };
    const image = new Image();
    image.src = element.imageDataUri;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = widthPx;
    canvas.height = heightPx;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    context.fillStyle = "#fff";
    context.fillRect(0, 0, widthPx, heightPx);
    context.drawImage(image, 0, 0, widthPx, heightPx);
    const { data } = context.getImageData(0, 0, widthPx, heightPx);
    const gray = new Uint8Array(widthPx * heightPx);
    for (let index = 0; index < gray.length; index += 1) {
      gray[index] = Math.round(0.299 * data[index * 4] + 0.587 * data[index * 4 + 1] + 0.114 * data[index * 4 + 2]);
    }
    let binary = "";
    for (let index = 0; index < gray.length; index += 8192) binary += String.fromCharCode(...gray.subarray(index, index + 8192));
    const raster = { widthPx, heightPx, gray: btoa(binary) };
    rasterCache.set(key, raster);
    return { key, raster };
  }

  async function prepareRasters(documentModel = ctx.readDocument()) {
    // Text outlines of system fonts need their file bytes before any planning step.
    await prepareSystemOutlineFonts(documentModel.elements);
    const rasters = {};
    for (const element of documentModel.elements) {
      if (element.type !== "image") continue;
      const layer = documentModel.layers.find(({ id }) => id === element.layerId);
      if (!layer?.enabled) continue;
      try {
        rasters[element.id] = (await decodeImageGray(element, Math.max(0.05, layer.fillSpacingMm))).raster;
      } catch {
        // The planner reports the unsupported image with its stable error code.
      }
    }
    ctx.currentRasters = rasters;
    return rasters;
  }

  function readJobPlacement() {
    const workCoordinateSystem = ctx.byId("work-system").value;
    return {
      rasters: ctx.currentRasters,
      imageMode: ctx.byId("image-mode").value,
      ...jobStartSettings(ctx.byId("start-mode").value, ctx.byId("start-anchor").value),
      ...(workCoordinateSystem ? { workCoordinateSystem } : {})
    };
  }

  function createMachinePlan({ allowDefaultSmax = false, documentModel = ctx.readDocument() } = {}) {
    return planGrblJob(documentModel, {
      maxSpindleSpeed: machineMaxSpindleSpeed(allowDefaultSmax),
      ...ctx.controllerJobSettings(),
      ...readJobPlacement()
    });
  }

  async function exportGcode() {
    await prepareRasters();
    const plan = createMachinePlan();
    ctx.downloadFile(plan.gcode, "commburn-trabalho.gcode", "text/plain;charset=utf-8");
    ctx.showNotice("G-code GRBL exportado. Confira a origem e os limites da máquina antes de executar.");
  }

  return { machineMaxSpindleSpeed, prepareRasters, readJobPlacement, createMachinePlan, exportGcode };
}
