// Toolbar, canvas controller, keyboard shortcuts and view zoom wiring.
// Editor state stays in app.js and is accessed through ctx.
import { CanvasController } from "./canvas-controller.js";
import { TOOLS, connectToolbar } from "./toolbar.js";
import { ZOOM_DEFAULT, ZOOM_MAX, ZOOM_MIN, ZOOM_STEP, clampZoom, scrollDeltaToKeepAnchor, zoomByFactor, zoomPercent } from "./zoom.js";
import { attachStagePan } from "./stage-pan.js";
import { installShortcuts } from "./shortcuts.js";
import { pathAspectRatio, restoreProportionPatch, restoreTextProportionPatch } from "../core/aspect.js";
import { unlockedElementIds } from "../core/document.js";

export function createEditorWiring(ctx) {
  const toolbar = connectToolbar(ctx.byId("action-toolbar"), (toolId) => {
    ctx.activeTool = toolId;
    if (toolId === "edit") ctx.revealInspector();
    const button = ctx.byId("action-toolbar").querySelector(`[data-tool="${toolId}"]`);
    const tool = TOOLS.find((candidate) => candidate.id === toolId);
    const label = ctx.i18n.t(tool?.labelKey ?? "ui.tools.select.label");
    const description = ctx.i18n.t(tool?.descriptionKey ?? "ui.tools.select.description");
    const key = button?.querySelector("kbd")?.textContent ?? "";
    ctx.byId("tool-status").textContent = ctx.i18n.t("ui.tools.status", { tool: label, description, shortcut: ctx.i18n.t("ui.tools.shortcut", { key }) });
    ctx.renderActiveToolStatus();
    ctx.artboard.dataset.tool = toolId;
    ctx.drawSizeHandles();
  }, { t: ctx.i18n.t });

  const canvasController = new CanvasController(ctx.artboard, {
    getDocument: () => ctx.currentDocument,
    getTool: () => ctx.activeTool,
    getSelectedIds: () => [...ctx.selectedIds],
    getLockRatio: () => ctx.byId("object-lock-ratio").checked,
    prepareElementTransform: () => {
      if (ctx.movedNodesNeedTransformRefresh) ctx.renderPreview();
    },
    select: ctx.selectObjectWithOptions,
    selectMany: ctx.selectObjects,
    deselect: () => ctx.selectObject(null),
    notify: ctx.showNotice,
    revealInspector: ctx.revealInspector,
    contextMenu: ctx.showObjectContextMenu,
    update: (id, patch) => {
      ctx.selectedId = id;
      const element = ctx.currentDocument.elements.find((candidate) => candidate.id === id);
      if (ctx.currentDocument.layers.find((layer) => layer.id === element?.layerId)?.locked) {
        ctx.showNotice("A camada está bloqueada. Desbloqueie-a para mover ou transformar este objeto.");
        return;
      }
      ctx.updateSelected(patch, false);
    },
    updateMany: (updates) => ctx.updateMany(updates, false),
    previewMove: ctx.previewMoveSelection,
    previewHandlesTransform: (transform) => ctx.drawSizeHandles(null, transform),
    snapMoveDelta: ctx.snapMoveDelta,
    previewMatrix: ctx.previewMatrixSelection,
    previewElement: ctx.previewElementSelection,
    clearMovePreview: ctx.clearMovePreview,
    commit: ctx.commitHistory
  });

  installShortcuts({
    setTool: (toolId) => toolbar.setTool(toolId),
    undo: () => {
      const previous = ctx.history.undo();
      if (previous) ctx.restoreDocument(previous);
    },
    redo: () => {
      const next = ctx.history.redo();
      if (next) ctx.restoreDocument(next);
    },
    export: () => {
      try { ctx.exportSvg(); } catch (error) { ctx.showNotice(error); }
    },
    save: () => {
      ctx.saveProject().catch((error) => ctx.showNotice(error));
    },
    remove: ctx.removeSelectedObject,
    selectAll: () => ctx.changeSelection(unlockedElementIds(ctx.currentDocument)),
    duplicate: ctx.duplicateSelectedObject,
    copy: ctx.copySelectedObjects,
    paste: ctx.pasteCopiedObjects,
    addText: () => {
      try { ctx.addText(); } catch (error) { ctx.showNotice(error); }
    },
    help: ctx.showShortcuts,
    deselect: () => ctx.selectObject(null)
  });
  ctx.byId("shortcut-help").addEventListener("click", ctx.showShortcuts);
  ctx.byId("shortcuts-dialog").querySelector(".dialog-close").addEventListener("click", () => ctx.byId("shortcuts-dialog").close());
  ctx.byId("open-path-editor").addEventListener("click", ctx.openPathEditor);

  async function restoreSelectedProportion() {
    const element = ctx.currentDocument.elements.find((item) => item.id === ctx.selectedId);
    if (!element) return;
    if (element.type === "text") {
      ctx.updateSelected(restoreTextProportionPatch());
      return;
    }
    let ratio = null;
    if (element.type === "path") ratio = pathAspectRatio(element.pathData);
    else if (element.type === "image") ratio = await ctx.loadNaturalRatio(element.imageDataUri);
    else if (element.type === "svg-image") ratio = await ctx.loadNaturalRatio(element.svgDataUri);
    const patch = restoreProportionPatch(element, ratio);
    if (element.type === "image") patch.preserveAspectRatio = "none";
    ctx.updateSelected(patch);
  }

  ctx.byId("restore-ratio").addEventListener("click", () => {
    void restoreSelectedProportion().catch((error) => ctx.showNotice(error));
  });

  ctx.byId("edit-image").addEventListener("click", () => {
    void ctx.openImageEditor().catch((error) => ctx.showNotice(error));
  });
  ctx.byId("open-image-vectorizer").addEventListener("click", ctx.openImageVectorizer);
  ctx.byId("apply-image-vector").addEventListener("click", ctx.applyImageVectorization);
  ctx.byId("apply-image-edit").addEventListener("click", () => {
    void ctx.applyImageEdit().catch((error) => ctx.showNotice(error));
  });
  ctx.byId("cancel-image-edit").addEventListener("click", () => ctx.byId("image-edit-dialog").close());
  ctx.byId("image-edit-dialog").addEventListener("close", () => {
    ctx.rasterImageEditor?.destroy();
    ctx.rasterImageEditor = null;
    ctx.pendingImageEdit = null;
    ctx.byId("image-editor-container").replaceChildren();
    ctx.byId("apply-image-edit").disabled = true;
  });
  ctx.byId("image-vector-dialog").addEventListener("close", () => {
    ctx.imageVectorPreviewSequence += 1;
    ctx.cancelImageTracePreview();
    ctx.imageVectorResult = null;
    ctx.imageVectorColors = new Set();
    ctx.imageVectorSourceId = null;
    ctx.byId("image-vector-color-options").replaceChildren();
  });
  for (const id of [
    "image-vector-colors", "image-vector-pathomit",
    "image-vector-line-tolerance", "image-vector-curve-tolerance"
  ]) {
    ctx.byId(id).addEventListener("input", () => {
      void ctx.updateImageVectorPreview();
    });
  }
  ctx.byId("image-vector-border-mode").addEventListener("change", ctx.updateImageVectorStyleControls);
  ctx.byId("image-vector-border-width").addEventListener("input", ctx.updateImageVectorStyleControls);

  function renderZoomControls() {
    ctx.zoomResetButton.textContent = zoomPercent(ctx.viewZoom);
    ctx.zoomOutButton.disabled = ctx.viewZoom <= ZOOM_MIN;
    ctx.zoomInButton.disabled = ctx.viewZoom >= ZOOM_MAX;
  }

  // Changes the view zoom only; the project and its millimetre values are untouched.
  // The content point under `anchor` (client coordinates) stays in place; by default that is the visible centre.
  function setViewZoom(level, anchor = null) {
    const nextZoom = clampZoom(level);
    if (nextZoom === ctx.viewZoom) return;
    const stageBox = ctx.stage.getBoundingClientRect();
    const before = ctx.artboard.getBoundingClientRect();
    const point = anchor ?? {
      x: stageBox.left + ctx.stage.clientLeft + ctx.stage.clientWidth / 2,
      y: stageBox.top + ctx.stage.clientTop + ctx.stage.clientHeight / 2
    };
    ctx.viewZoom = nextZoom;
    ctx.resizeBoard();
    ctx.rasterPreview.updateSelectionScale();
    renderZoomControls();
    const after = ctx.artboard.getBoundingClientRect();
    ctx.stage.scrollLeft += scrollDeltaToKeepAnchor(point.x, { start: before.left, size: before.width }, { start: after.left, size: after.width });
    ctx.stage.scrollTop += scrollDeltaToKeepAnchor(point.y, { start: before.top, size: before.height }, { start: after.top, size: after.height });
  }

  ctx.zoomOutButton.addEventListener("click", () => setViewZoom(zoomByFactor(ctx.viewZoom, 1 / ZOOM_STEP)));
  ctx.zoomInButton.addEventListener("click", () => setViewZoom(zoomByFactor(ctx.viewZoom, ZOOM_STEP)));
  ctx.zoomResetButton.addEventListener("click", () => setViewZoom(ZOOM_DEFAULT));
  // Ctrl/Cmd + wheel (and trackpad pinch, which browsers report the same way) zooms the stage around the pointer.
  ctx.stage.addEventListener("wheel", (event) => {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    setViewZoom(zoomByFactor(ctx.viewZoom, Math.exp(-event.deltaY * 0.002)), { x: event.clientX, y: event.clientY });
  }, { passive: false });
  renderZoomControls();
  const panToggle = document.getElementById("pan-toggle");
  if (panToggle) attachStagePan(ctx.stage, canvasController, panToggle);

  return { toolbar, restoreSelectedProportion, setViewZoom };
}
