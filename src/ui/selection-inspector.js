// Selection state transitions, inspector synchronisation and layer list rendering.
// The document/selection state itself stays in app.js, accessed through ctx getters/setters.
import { RasterPreview } from "./raster-preview.js";
import { createDocument } from "../core/document.js";
import { hasOutlineFont } from "../core/text-to-path.js";
import { getInspectorSections } from "./inspector-state.js";
import { selectMany as mergeSelection, selectOne } from "./selection.js";

export function createSelectionInspector(ctx) {
  function syncInspector() {
    const inspector = ctx.byId("object-inspector");
    const selectedIdSet = new Set(ctx.selectedIds);
    const selectedElements = ctx.currentDocument.elements.filter((element) => selectedIdSet.has(element.id));
    ctx.selectedIds = selectedElements.map((element) => element.id);
    ctx.selectedId = ctx.selectedIds.at(-1) ?? null;
    const selected = ctx.currentDocument.elements.find((element) => element.id === ctx.selectedId);
    const isMultiple = selectedElements.length > 1;
    inspector.hidden = selectedElements.length === 0;
    const { isText, isPath, isImage, isSvgImage } = getInspectorSections(selected);
    ctx.byId("text-inspector-fields").hidden = !isText;
    ctx.byId("path-inspector-fields").hidden = !isPath;
    ctx.byId("image-inspector-fields").hidden = !isImage;
    ctx.byId("svg-inspector-fields").hidden = !isSvgImage;
    ctx.byId("single-selection-fields").hidden = isMultiple;
    ctx.byId("multi-selection-message").hidden = !isMultiple;
    renderLayers();
    ctx.syncQuickProperties();
    if (!selected) return;
    if (isMultiple) {
      ctx.byId("inspector-kind").textContent = ctx.i18n.t("ui.inspector.selectedCount", { count: selectedElements.length });
      const hasLockedLayer = selectedElements.some((element) =>
        ctx.currentDocument.layers.find((layer) => layer.id === element.layerId)?.locked
      );
      ctx.removeButton.disabled = hasLockedLayer;
      ctx.byId("duplicate-selection").disabled = hasLockedLayer;
      return;
    }

    ctx.byId("inspector-kind").textContent = `${ctx.i18n.t(`ui.inspector.type.${selected.type}`)} · ${selected.id}`;
    ctx.byId("shape-properties").hidden = isText;
    ctx.byId("object-lock-ratio-field").hidden = isText;
    ctx.byId("restore-ratio").hidden = !["text", "path", "image", "svg-image"].includes(selected.type);
    ctx.byId("object-text").value = isText ? selected.text : "";
    ctx.byId("object-font").value = selected.fontFamily ?? "sans-serif";
    ctx.byId("object-font-bold").checked = selected.fontWeight === "bold";
    ctx.byId("object-font-italic").checked = selected.fontStyle === "italic";
    const fontMissing = isText && ctx.missingFontElementIds.has(selected.id);
    const fontNoOutline = isText && !fontMissing && !hasOutlineFont(selected.fontFamily);
    ctx.byId("missing-font-hint").hidden = !fontMissing && !fontNoOutline;
    ctx.byId("missing-font-hint").textContent = fontMissing
      ? ctx.i18n.t("ui.inspector.missingFont", { fontFamily: selected.fontFamily })
      : fontNoOutline ? ctx.i18n.t("ui.inspector.systemFontNoOutline", { fontFamily: selected.fontFamily }) : "";
    ctx.byId("object-x").value = selected.xMm;
    ctx.byId("object-y").value = selected.yMm;
    ctx.byId("object-width").value = selected.widthMm ?? "";
    ctx.byId("object-height").value = selected.heightMm ?? "";
    const positiveDimensions = ["rect", "ellipse"].includes(selected.type);
    ctx.byId("object-width").min = positiveDimensions ? "0.1" : "0";
    ctx.byId("object-height").min = positiveDimensions ? "0.1" : "0";
    ctx.byId("object-rotation").value = selected.rotationDeg;
    ctx.byId("object-skew-x").value = selected.skewXDeg;
    ctx.byId("object-skew-y").value = selected.skewYDeg;
    const layerLocked = ctx.currentDocument.layers.find((layer) => layer.id === selected.layerId)?.locked ?? false;
    for (const input of inspector.querySelectorAll("input, textarea, select, button")) {
      input.disabled = layerLocked && input.id !== "object-layer";
    }
    ctx.byId("object-layer").replaceChildren(...ctx.currentDocument.layers.map((layer, index) => new Option(getLayerDisplayName(layer, index), layer.id)));
    ctx.byId("object-layer").value = selected.layerId;
    const imageLayer = ctx.currentDocument.layers.find((layer) => layer.id === selected.layerId);
    ctx.byId("open-image-vectorizer").disabled = !isImage || layerLocked;
    ctx.removeButton.disabled = layerLocked;
    ctx.byId("duplicate-selection").disabled = layerLocked;
  }

  function renderLayers() {
    const displayLayers = ctx.currentDocument.layers.map((layer, index) => ({
      ...layer,
      name: getLayerDisplayName(layer, index)
    }));
    ctx.layersPanel?.render(displayLayers, ctx.currentDocument.elements, ctx.activeLayerId);
    ctx.updateMachineControls();
  }

  function renderLayersForLocale() {
    const active = document.activeElement?.closest("#layers-list [data-layer-property]");
    const focusState = active ? {
      layerId: active.closest("[data-layer-id]")?.dataset.layerId,
      property: active.dataset.layerProperty,
      value: active.type === "checkbox" ? active.checked : active.value,
      selectionStart: active.type === "text" ? active.selectionStart : null,
      selectionEnd: active.type === "text" ? active.selectionEnd : null
    } : null;
    renderLayers();
    if (!focusState?.layerId) return;
    const replacement = [...ctx.layersPanel.root.querySelectorAll("[data-layer-property]")].find((control) =>
      control.dataset.layerProperty === focusState.property
        && control.closest("[data-layer-id]")?.dataset.layerId === focusState.layerId
    );
    if (!replacement) return;
    if (replacement.type === "checkbox") replacement.checked = focusState.value;
    else replacement.value = focusState.value;
    replacement.focus({ preventScroll: true });
    if (focusState.selectionStart !== null && replacement.type === "text") {
      replacement.setSelectionRange(focusState.selectionStart, focusState.selectionEnd);
    }
  }

  function renderInspectorLocale() {
    const selectedElements = ctx.currentDocument.elements.filter((element) => ctx.selectedIds.includes(element.id));
    const selected = selectedElements.at(-1);
    const kind = ctx.byId("inspector-kind");
    if (selectedElements.length > 1) {
      kind.textContent = ctx.i18n.t("ui.inspector.selectedCount", { count: selectedElements.length });
    } else if (selected) {
      kind.textContent = `${ctx.i18n.t(`ui.inspector.type.${selected.type}`)} · ${selected.id}`;
    } else {
      kind.textContent = ctx.i18n.t("ui.inspector.selected");
    }
    const layerSelect = ctx.byId("object-layer");
    const selectedLayerId = layerSelect.value;
    layerSelect.replaceChildren(...ctx.currentDocument.layers.map((layer, index) => new Option(getLayerDisplayName(layer, index), layer.id)));
    layerSelect.value = selectedLayerId;
  }

  function getLayerDisplayName(layer, index) {
    const generated = ctx.generatedLayerNames.get(layer.id);
    if (generated?.kind === "engraving") return ctx.i18n.t("ui.layers.defaultEngravingName");
    if (generated?.kind === "numbered") return ctx.i18n.t("ui.layers.defaultName", { index: index + 1 });
    if (generated?.kind === "copy") {
      const sourceIndex = ctx.currentDocument.layers.findIndex((candidate) => candidate.id === generated.sourceId);
      const source = ctx.currentDocument.layers[sourceIndex];
      const sourceMarker = source && ctx.generatedLayerNames.get(source.id);
      const sourceName = source && sourceMarker ? getLayerDisplayName(source, sourceIndex) : generated.sourceName;
      return `${ctx.i18n.t("ui.layers.copyName", { name: sourceName })}${generated.suffix ?? ""}`;
    }
    return layer.name;
  }

  function selectObject(id) {
    ctx.selectedIds = id ? [id] : [];
    ctx.selectedId = id;
    const selected = ctx.currentDocument.elements.find((element) => element.id === id);
    if (selected) ctx.activeLayerId = selected.layerId;
    syncInspector();
    ctx.renderSelectionOnly();
  }

  function changeSelection(ids) {
    const availableIds = new Set(ctx.currentDocument.elements.map((element) => element.id));
    const nextIds = [...new Set(ids)].filter((id) => availableIds.has(id));
    if (nextIds.length === ctx.selectedIds.length && nextIds.every((id, index) => id === ctx.selectedIds[index])) return;
    ctx.selectedIds = nextIds;
    ctx.selectedId = ctx.selectedIds.at(-1) ?? null;
    if (ctx.selectedIds.length === 1) {
      const selected = ctx.currentDocument.elements.find((element) => element.id === ctx.selectedId);
      if (selected) ctx.activeLayerId = selected.layerId;
    }
    syncInspector();
    ctx.renderSelectionOnly();
  }

  function selectObjectWithOptions(id, options = {}) {
    changeSelection(selectOne(ctx.selectedIds, id, options));
  }

  function selectObjects(ids, options = {}) {
    changeSelection(mergeSelection(ctx.selectedIds, ids, options));
  }

  function updateSelected(patch, saveHistory = true, refreshInspector = true) {
    const index = ctx.currentDocument.elements.findIndex((element) => element.id === ctx.selectedId);
    if (index < 0) return;
    try {
      const elements = ctx.currentDocument.elements.map((element, itemIndex) =>
        itemIndex === index ? { ...element, ...patch } : element
      );
      ctx.currentDocument = createDocument({ ...ctx.currentDocument, elements });
      if (refreshInspector) syncInspector();
      ctx.renderPreview();
      if (saveHistory) ctx.commitHistory();
    } catch (error) {
      ctx.showNotice(error);
    }
  }

  const rasterPreview = new RasterPreview(ctx.artboard, ctx.objects);


  // Phone widths show the tools sheet through a floating button; only the mobile build has these elements.
  const toolsSheet = ctx.byId("workspace-sidebar");
  const toolsSheetToggle = document.getElementById("mobile-panels-toggle");
  const toolsSheetScrim = document.getElementById("mobile-scrim");
  if (toolsSheetToggle && toolsSheetScrim) {
    const setToolsSheetOpen = (open) => {
      toolsSheet.classList.toggle("is-open", open);
      toolsSheetToggle.setAttribute("aria-expanded", String(open));
      toolsSheetScrim.hidden = !open;
    };
    toolsSheetToggle.addEventListener("click", () => setToolsSheetOpen(!toolsSheet.classList.contains("is-open")));
    toolsSheetScrim.addEventListener("click", () => setToolsSheetOpen(false));
    const toolsSheetGrip = document.createElement("div");
    toolsSheetGrip.className = "sheet-grip";
    toolsSheetGrip.setAttribute("aria-hidden", "true");
    toolsSheet.prepend(toolsSheetGrip);
    let sheetDragStartY = null;
    let sheetDragOffset = 0;
    toolsSheetGrip.addEventListener("pointerdown", (event) => {
      if (!toolsSheet.classList.contains("is-open") || !window.matchMedia("(max-width: 620px)").matches) return;
      sheetDragStartY = event.clientY;
      toolsSheetGrip.setPointerCapture(event.pointerId);
      toolsSheet.style.transition = "none";
    });
    toolsSheetGrip.addEventListener("pointermove", (event) => {
      if (sheetDragStartY === null) return;
      sheetDragOffset = Math.max(0, event.clientY - sheetDragStartY);
      toolsSheet.style.transform = `translateY(${sheetDragOffset}px)`;
    });
    const endSheetDrag = () => {
      if (sheetDragStartY === null) return;
      const closing = sheetDragOffset > toolsSheet.offsetHeight * 0.3;
      sheetDragStartY = null;
      sheetDragOffset = 0;
      toolsSheet.style.transition = "";
      toolsSheet.style.transform = "";
      if (closing) setToolsSheetOpen(false);
    };
    toolsSheetGrip.addEventListener("pointerup", endSheetDrag);
    toolsSheetGrip.addEventListener("pointercancel", endSheetDrag);
  }

  function previewMoveSelection(ids, dxMm, dyMm) {
    rasterPreview.preview(ids, dxMm, dyMm);
  }

  function clearMovePreview(options) {
    const hadMove = Boolean(rasterPreview.move);
    ctx.movePreviewPendingDrop = rasterPreview.finish(options);
    if (hadMove) void rasterPreview.showSelection(ctx.selectedIds);
    ctx.drawSizeHandles();
  }

  function updateMany(updates, saveHistory = true) {
    const dropped = ctx.movePreviewPendingDrop;
    ctx.movePreviewPendingDrop = false;
    const patches = new Map(updates.map(({ id, patch }) => [id, patch]));
    try {
      const elementsById = new Map(ctx.currentDocument.elements.map((element) => [element.id, element]));
      const layersById = new Map(ctx.currentDocument.layers.map((layer) => [layer.id, layer]));
      for (const id of patches.keys()) {
        const element = elementsById.get(id);
        if (!element) throw new RangeError(`Objeto selecionado não encontrado: ${id}`);
        if (layersById.get(element.layerId)?.locked) {
          throw new Error("Desbloqueie todas as camadas selecionadas antes de transformar os objetos.");
        }
      }
      const elements = ctx.currentDocument.elements.map((element) =>
        patches.has(element.id) ? { ...element, ...patches.get(element.id) } : element
      );
      ctx.currentDocument = createDocument({ ...ctx.readDocument(), elements });
      if (ctx.selectedIds.length === 1) syncInspector();
      if (dropped) {
        ctx.movedNodesNeedTransformRefresh = true;
        ctx.renderJobMarkers(ctx.currentDocument);
        ctx.renderSelectionStatus();
        ctx.drawSizeHandles();
      } else {
        ctx.renderPreview();
      }
      if (saveHistory) ctx.commitHistory();
    } catch (error) {
      if (dropped) ctx.renderPreview();
      ctx.showNotice(error);
    }
  }


  return { syncInspector, renderLayers, renderLayersForLocale, renderInspectorLocale, getLayerDisplayName, selectObject, changeSelection, selectObjectWithOptions, selectObjects, updateSelected, rasterPreview, previewMoveSelection, clearMovePreview, updateMany };
}
