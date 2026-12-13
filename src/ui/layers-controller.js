// Layer creation and the layers panel wiring, plus the shortcuts dialog.
// Document state stays in app.js and is accessed through ctx.
import { LayersPanel } from "./layers-panel.js";
import { SHORTCUTS } from "./shortcuts.js";
import { TOOLS } from "./toolbar.js";
import { createDocument } from "../core/document.js";

export function createLayersController(ctx) {
  function showShortcuts() {
    const list = ctx.byId("shortcuts-list");
    list.replaceChildren(...SHORTCUTS.map(({ keys, translationKey, toolId }) => {
      const row = document.createElement("tr");
      const keyCell = document.createElement("td");
      const descriptionCell = document.createElement("td");
      keyCell.textContent = keys;
      const tool = TOOLS.find((candidate) => candidate.id === toolId);
      descriptionCell.textContent = ctx.i18n.t(translationKey, { tool: tool ? ctx.i18n.t(tool.labelKey) : "" });
      row.append(keyCell, descriptionCell);
      return row;
    }));
    ctx.byId("shortcuts-dialog").showModal();
  }

  function createLayerRecord() {
    const layerIndex = ctx.currentDocument.layers.length + 1;
    const layer = {
      id: `layer-${crypto.randomUUID()}`,
      name: ctx.i18n.t("ui.layers.defaultName", { index: layerIndex }),
      operation: "engrave",
      feedMmPerMinute: 300,
      powerPercent: 10,
      passes: 1,
      fillSpacingMm: 1,
      fillAlgorithm: "horizontal-serpentine",
      objectOrder: "document",
      enabled: true,
      visible: true,
      locked: false,
      color: ["#3978eb", "#e58a2d", "#32a77f", "#9665d8", "#d65d8c", "#5a718f"][layerIndex % 6]
    };
    ctx.generatedLayerNames.set(layer.id, { kind: "numbered" });
    return layer;
  }

  function addLayer() {
    const layer = createLayerRecord();
    ctx.currentDocument = createDocument({ ...ctx.currentDocument, layers: [...ctx.currentDocument.layers, layer] });
    ctx.activeLayerId = layer.id;
    ctx.selectedId = null;
    ctx.selectedIds = [];
    ctx.syncInspector();
    ctx.renderPreview();
    ctx.commitHistory();
  }

  function flashActiveLayer() {
    void ctx.rasterPreview.flash(ctx.activeLayerId);
  }

  const layersPanel = new LayersPanel(ctx.byId("layers-list"), {
    t: ctx.i18n.t,
    onSelect: (layerId) => {
      ctx.activeLayerId = layerId;
      ctx.selectedId = null;
      ctx.selectedIds = [];
      ctx.syncInspector();
      ctx.renderSelectionOnly();
      flashActiveLayer();
    },
    onAdd: addLayer,
    onUpdate: (layerId, patch) => {
      try {
        ctx.currentDocument = createDocument({
          ...ctx.currentDocument,
          layers: ctx.currentDocument.layers.map((layer) => layer.id === layerId ? { ...layer, ...patch } : layer)
        });
        if (Object.hasOwn(patch, "name")) ctx.generatedLayerNames.delete(layerId);
        ctx.syncInspector();
        ctx.renderPreview();
        ctx.commitHistory();
      } catch (error) {
        ctx.showNotice(error);
      }
    },
    onDelete: (layerId) => {
      if (ctx.currentDocument.layers.length <= 1) return;
      const remainingLayers = ctx.currentDocument.layers.filter((layer) => layer.id !== layerId);
      const fallback = remainingLayers[0];
      const elements = ctx.currentDocument.elements.map((element) =>
        element.layerId === layerId ? { ...element, layerId: fallback.id } : element
      );
      ctx.currentDocument = createDocument({ ...ctx.currentDocument, layers: remainingLayers, elements });
      ctx.generatedLayerNames.delete(layerId);
      if (ctx.activeLayerId === layerId) ctx.activeLayerId = fallback.id;
      ctx.syncInspector();
      ctx.renderPreview();
      ctx.commitHistory();
    },
    onDuplicate: ctx.duplicateLayer,
    onMove: (layerId, direction) => {
      if (direction !== "up" && direction !== "down") return;
      const index = ctx.currentDocument.layers.findIndex((layer) => layer.id === layerId);
      const targetIndex = index + (direction === "up" ? -1 : 1);
      if (index < 0 || targetIndex < 0 || targetIndex >= ctx.currentDocument.layers.length) return;
      const layers = [...ctx.currentDocument.layers];
      [layers[index], layers[targetIndex]] = [layers[targetIndex], layers[index]];
      ctx.currentDocument = createDocument({ ...ctx.currentDocument, layers });
      ctx.renderPreview();
      ctx.commitHistory();
    }
  });

  ctx.byId("add-layer").addEventListener("click", (event) => {
    if (event.detail > 1) return;
    addLayer();
  });
  ctx.byId("object-layer").addEventListener("change", (event) => {
    const layer = ctx.currentDocument.layers.find((candidate) => candidate.id === event.target.value);
    if (!layer || layer.locked) return;
    ctx.moveSelectionToLayer(layer.id);
    ctx.renderLayers();
  });

  return { showShortcuts, createLayerRecord, addLayer, layersPanel };
}
