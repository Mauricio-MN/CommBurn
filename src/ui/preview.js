// Notice display, selection/tool status and the main SVG preview rendering.
// Document state stays in app.js and is accessed through ctx.
import { TOOLS } from "./toolbar.js";
import { isFontInstalled } from "../font-availability.js";
import { renderSvg } from "../core/document.js";
import { showNumberFieldError } from "./field-validation.js";
import { applyStageOutline, fitTextStageOutlines, stageTextOutline } from "./stage-outlines.js";

export function createPreview(ctx) {
  function showNotice(message) {
    if (message instanceof ctx.FieldValidationError) {
      showNumberFieldError(message.input, message.result, ctx.i18n.t, message.message);
      message.input.focus({ preventScroll: true });
      return;
    }
    const text = message instanceof Error ? ctx.formatError(message) : message;
    ctx.notice.textContent = text;
    ctx.noticeLog.value = text;
    ctx.notice.classList.add("visible");
    clearTimeout(ctx.noticeTimer);
    ctx.noticeTimer = setTimeout(() => ctx.notice.classList.remove("visible"), 3000);
  }


  function renderSelectionStatus() {
    ctx.selectionStatus.textContent = ctx.selectedIds.length === 0
      ? ctx.i18n.t("ui.canvas.noSelection")
      : ctx.selectedIds.length === 1
        ? ctx.i18n.t("ui.canvas.selectionOne", { id: ctx.selectedId })
        : ctx.i18n.t("ui.canvas.selectionCount", { count: ctx.selectedIds.length });
  }

  function renderActiveToolStatus() {
    const tool = TOOLS.find((candidate) => candidate.id === ctx.activeTool);
    const button = ctx.byId("action-toolbar").querySelector(`[data-tool="${ctx.activeTool}"]`);
    const label = ctx.i18n.t(tool?.labelKey ?? "ui.tools.select.label");
    const key = button?.querySelector("kbd")?.textContent ?? "";
    ctx.byId("active-tool-status").textContent = ctx.i18n.t("ui.canvas.activeTool", { tool: label, key });
  }


  function updateSelectionControls() {
    renderSelectionStatus();
    const selectedIdSet = new Set(ctx.selectedIds);
    const selected = ctx.currentDocument.elements.filter((element) => selectedIdSet.has(element.id));
    const hasLockedLayer = selected.some((element) =>
      ctx.currentDocument.layers.find((layer) => layer.id === element.layerId)?.locked
    );
    ctx.removeButton.disabled = selected.length === 0 || hasLockedLayer;
    ctx.byId("duplicate-selection").disabled = selected.length === 0 || hasLockedLayer;
    ctx.renderLayers();
    ctx.updateMachineControls();
  }

  function renderSelectionOnly() {
    ctx.rasterPreview.reset();
    const selection = new Set(ctx.selectedIds);
    for (const node of ctx.objects.children) node.classList.toggle("selected", selection.has(node.dataset.id));
    void ctx.rasterPreview.showSelection(ctx.selectedIds);
    updateSelectionControls();
    ctx.drawSizeHandles();
  }

  function renderPreview() {
    try {
      ctx.rasterPreview.reset();
      ctx.currentDocument = ctx.readDocument();
      const { widthMm, heightMm } = ctx.currentDocument;
      ctx.artboard.setAttribute("viewBox", `0 0 ${widthMm} ${heightMm}`);
      ctx.artboard.setAttribute("preserveAspectRatio", "xMidYMid meet");
      let clipPath = ctx.artboard.querySelector("#artboard-object-clip");
      if (!clipPath) {
        let defs = ctx.artboard.querySelector(":scope > defs[data-artboard-defs]");
        if (!defs) {
          defs = document.createElementNS(ctx.SVG_NS, "defs");
          defs.dataset.artboardDefs = "";
          ctx.artboard.prepend(defs);
        }
        clipPath = document.createElementNS(ctx.SVG_NS, "clipPath");
        clipPath.id = "artboard-object-clip";
        clipPath.setAttribute("clipPathUnits", "userSpaceOnUse");
        clipPath.append(document.createElementNS(ctx.SVG_NS, "rect"));
        defs.append(clipPath);
      }
      const clipRect = clipPath.querySelector("rect");
      clipRect.setAttribute("x", "0");
      clipRect.setAttribute("y", "0");
      clipRect.setAttribute("width", String(widthMm));
      clipRect.setAttribute("height", String(heightMm));
      ctx.objects.setAttribute("clip-path", "url(#artboard-object-clip)");
      ctx.resizeBoard(widthMm, heightMm);
      ctx.byId("canvas-size").textContent = `${widthMm} × ${heightMm} mm`;

      const svgDocument = new DOMParser().parseFromString(renderSvg({ ...ctx.currentDocument, origin: ctx.STAGE_ORIGIN }), "image/svg+xml");
      if (svgDocument.querySelector("parsererror")) throw new Error("Não foi possível desenhar este documento.");
      const elementsById = new Map(ctx.currentDocument.elements.map((element) => [element.id, element]));
      for (const text of Array.from(svgDocument.querySelectorAll("text"))) {
        const outline = stageTextOutline(text, elementsById.get(text.getAttribute("id")));
        if (outline) text.replaceWith(outline);
      }
      ctx.missingFontElementIds = new Set(
        ctx.currentDocument.elements
          .filter((element) => element.type === "text" && !isFontInstalled(element.fontFamily))
          .map((element) => element.id)
      );
      const selection = new Set(ctx.selectedIds);
      const nodes = Array.from(svgDocument.querySelectorAll("[id]"), (node) => {
        const nodeId = node.getAttribute("id");
        const imported = document.importNode(node, true);
        imported.dataset.id = nodeId;
        imported.dataset.layerId = node.closest("[data-layer-id]")?.getAttribute("data-layer-id") ?? "";
        applyStageOutline(imported);
        const layer = ctx.currentDocument.layers.find((candidate) => candidate.id === imported.dataset.layerId);
        if (layer?.locked) imported.dataset.locked = "true";
        if (ctx.missingFontElementIds.has(nodeId)) {
          // Shown with a generic face so the text stays visible while it blinks.
          imported.classList.add("missing-font");
          imported.setAttribute("font-family", "sans-serif");
        }
        if (selection.has(imported.dataset.id)) imported.classList.add("selected");
        return imported;
      });
      ctx.objects.replaceChildren(...nodes);
      fitTextStageOutlines(ctx.objects);
      ctx.drawSizeHandles();
      ctx.movedNodesNeedTransformRefresh = false;
      void ctx.rasterPreview.showSelection(ctx.selectedIds);
      ctx.renderJobMarkers(ctx.currentDocument);
      updateSelectionControls();
    } catch (error) {
      showNotice(error);
    }
  }

  return { showNotice, renderSelectionStatus, renderActiveToolStatus, renderSelectionOnly, renderPreview };
}
