// Object context menu and selection operations: move between layers,
// remove, copy/paste, duplicate objects and duplicate layers.
import { canMoveElementsToLayer } from "../core/image-layers.js";
import { createDocument } from "../core/document.js";

export function createSelectionOps(ctx) {
  const objectContextMenu = ctx.byId("object-context-menu");

  function hideObjectContextMenu() {
    objectContextMenu.hidden = true;
  }

  function showObjectContextMenu({ id, clientX, clientY }) {
    if (!ctx.selectedIds.includes(id)) ctx.selectObjectWithOptions(id);
    renderContextLayerMenu();
    objectContextMenu.hidden = false;
    const { width, height } = objectContextMenu.getBoundingClientRect();
    objectContextMenu.style.left = `${Math.max(0, Math.min(clientX, window.innerWidth - width - 8))}px`;
    objectContextMenu.style.top = `${Math.max(0, Math.min(clientY, window.innerHeight - height - 8))}px`;
    objectContextMenu.querySelector("button")?.focus();
  }

  function renderContextLayerMenu() {
    ctx.byId("context-layer-list").replaceChildren(...ctx.currentDocument.layers.map((layer, index) => {
      const item = document.createElement("button");
      item.className = "context-menu-item";
      item.type = "button";
      item.role = "menuitem";
      item.dataset.contextLayer = layer.id;
      item.disabled = layer.locked;
      const swatch = document.createElement("span");
      swatch.className = "context-swatch";
      swatch.style.backgroundColor = layer.color;
      item.append(swatch, ctx.getLayerDisplayName(layer, index));
      return item;
    }));
  }

  function moveSelectionToLayer(layerId) {
    const target = ctx.currentDocument.layers.find((layer) => layer.id === layerId);
    if (!target || target.locked) return;
    const movableIds = new Set(ctx.selectedIds.filter((id) => {
      const element = ctx.currentDocument.elements.find((candidate) => candidate.id === id);
      return element && !ctx.currentDocument.layers.find((layer) => layer.id === element.layerId)?.locked;
    }));
    if (movableIds.size === 0) return;
    if (!canMoveElementsToLayer(ctx.currentDocument.elements, movableIds, layerId)) {
      ctx.showNotice(ctx.i18n.t("ui.layers.kindMismatch"));
      ctx.syncInspector();
      return;
    }
    try {
      ctx.currentDocument = createDocument({
        ...ctx.currentDocument,
        elements: ctx.currentDocument.elements.map((element) => movableIds.has(element.id) ? { ...element, layerId } : element)
      });
      ctx.activeLayerId = layerId;
      ctx.syncInspector();
      ctx.renderPreview();
      ctx.commitHistory();
    } catch (error) {
      ctx.showNotice(error);
    }
  }

  objectContextMenu.addEventListener("click", (event) => {
    if (event.target.closest(".context-submenu > .context-menu-item")) return;
    const layerId = event.target.closest("[data-context-layer]")?.dataset.contextLayer;
    if (layerId) {
      hideObjectContextMenu();
      moveSelectionToLayer(layerId);
      return;
    }
    const action = event.target.closest("[data-context-action]")?.dataset.contextAction;
    hideObjectContextMenu();
    if (action === "properties") ctx.revealInspector();
    if (action === "duplicate") duplicateSelectedObject();
    if (action === "copy") copySelectedObjects();
    if (action === "remove") removeSelectedObject();
  });
  ctx.byId("copy-notice").addEventListener("click", async () => {
    if (!ctx.noticeLog.value) return;
    try {
      await navigator.clipboard.writeText(ctx.noticeLog.value);
    } catch {
      ctx.noticeLog.select();
      document.execCommand("copy");
    }
  });
  document.addEventListener("pointerdown", (event) => {
    if (!objectContextMenu.hidden && !objectContextMenu.contains(event.target)) hideObjectContextMenu();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") hideObjectContextMenu();
  });

  function removeSelectedObject() {
    if (ctx.selectedIds.length === 0) return;
    const selected = ctx.currentDocument.elements.filter((element) => ctx.selectedIds.includes(element.id));
    if (selected.some((element) => ctx.currentDocument.layers.find((layer) => layer.id === element.layerId)?.locked)) {
      ctx.showNotice("Desbloqueie todas as camadas selecionadas antes de remover objetos.");
      return;
    }
    ctx.currentDocument = createDocument({
      ...ctx.currentDocument,
      elements: ctx.currentDocument.elements.filter((element) => !ctx.selectedIds.includes(element.id))
    });
    ctx.selectedIds = [];
    ctx.selectedId = null;
    ctx.syncInspector();
    ctx.renderPreview();
    ctx.commitHistory();
  }

  function copySelectedObjects() {
    const selected = ctx.currentDocument.elements.filter((element) => ctx.selectedIds.includes(element.id));
    if (selected.length === 0) {
      ctx.showNotice("Selecione ao menos um objeto para copiar.");
      return;
    }
    ctx.copiedElements = selected.map((element) => ({ ...element }));
    ctx.pasteSequence = 0;
    ctx.showNotice(`${ctx.copiedElements.length} objeto(s) copiado(s). Selecione a camada de destino e use Ctrl+V.`);
  }

  function pasteCopiedObjects() {
    try {
      if (ctx.copiedElements.length === 0) {
        ctx.showNotice("Nenhum objeto copiado. Selecione objetos e use Ctrl+C primeiro.");
        return;
      }
      const targetLayer = ctx.currentDocument.layers.find((layer) => layer.id === ctx.activeLayerId);
      if (!targetLayer || targetLayer.locked) {
        throw new Error("Selecione uma camada de destino desbloqueada antes de colar.");
      }
      ctx.pasteSequence += 1;
      const offsetMm = ctx.pasteSequence * 5;
      const pasted = ctx.copiedElements.map((element) => ({
        ...element,
        id: `${element.type}-${crypto.randomUUID()}`,
        xMm: element.xMm + offsetMm,
        yMm: element.yMm + offsetMm,
        layerId: targetLayer.id
      }));
      ctx.currentDocument = createDocument({
        ...ctx.readDocument(),
        elements: [...ctx.currentDocument.elements, ...pasted]
      });
      ctx.selectedIds = pasted.map((element) => element.id);
      ctx.selectedId = ctx.selectedIds.at(-1);
      ctx.syncInspector();
      ctx.renderPreview();
      ctx.commitHistory();
      ctx.showNotice(`${pasted.length} objeto(s) colado(s) na camada "${targetLayer.name}".`);
    } catch (error) {
      ctx.showNotice(error);
    }
  }

  function duplicateSelectedObject() {
    try {
      const baseDocument = ctx.readDocument();
      const selected = baseDocument.elements.filter((element) => ctx.selectedIds.includes(element.id));
      if (selected.length === 0) return;
      if (selected.some((element) => baseDocument.layers.find((layer) => layer.id === element.layerId)?.locked)) {
        throw new Error("Desbloqueie todas as camadas selecionadas antes de duplicar objetos.");
      }
      const duplicates = selected.map((element) => ({
        ...element,
        id: `${element.type}-${ctx.nextId++}`,
        xMm: element.xMm + 5,
        yMm: element.yMm + 5
      }));
      ctx.currentDocument = createDocument({ ...baseDocument, elements: [...baseDocument.elements, ...duplicates] });
      ctx.selectedIds = duplicates.map((element) => element.id);
      ctx.selectedId = ctx.selectedIds.at(-1);
      ctx.syncInspector();
      ctx.renderPreview();
      ctx.commitHistory();
    } catch (error) {
      ctx.showNotice(error);
    }
  }

  function duplicateLayer(layerId) {
    try {
      const source = ctx.currentDocument.layers.find((layer) => layer.id === layerId);
      if (!source) throw new RangeError("A camada a duplicar não foi encontrada.");
      const sourceIndex = ctx.currentDocument.layers.findIndex((layer) => layer.id === source.id);
      const baseName = ctx.i18n.t("ui.layers.copyName", { name: ctx.getLayerDisplayName(source, sourceIndex) });
      let name = baseName;
      let suffix = 2;
      while (ctx.currentDocument.layers.some((layer) => layer.name === name)) {
        name = `${baseName} ${suffix++}`;
      }
      const duplicate = {
        ...source,
        id: `layer-${crypto.randomUUID()}`,
        name,
        locked: false
      };
      const sourceElements = ctx.currentDocument.elements.filter((element) => element.layerId === source.id);
      const duplicatedElements = sourceElements.map((element) => ({
        ...element,
        id: `${element.type}-${crypto.randomUUID()}`,
        layerId: duplicate.id
      }));
      const layerIndex = ctx.currentDocument.layers.findIndex((layer) => layer.id === source.id);
      const layers = [...ctx.currentDocument.layers];
      layers.splice(layerIndex + 1, 0, duplicate);
      ctx.currentDocument = createDocument({
        ...ctx.readDocument(),
        layers,
        elements: [...ctx.currentDocument.elements, ...duplicatedElements]
      });
      ctx.generatedLayerNames.set(duplicate.id, {
        kind: "copy",
        sourceId: source.id,
        sourceName: ctx.getLayerDisplayName(source, sourceIndex),
        suffix: name === baseName ? "" : ` ${suffix - 1}`
      });
      ctx.activeLayerId = duplicate.id;
      ctx.selectedIds = duplicatedElements.map((element) => element.id);
      ctx.selectedId = ctx.selectedIds.at(-1) ?? null;
      ctx.syncInspector();
      ctx.renderPreview();
      ctx.commitHistory();
      ctx.showNotice(ctx.i18n.t("ui.layers.duplicateNotice", {
        name: ctx.getLayerDisplayName(source, sourceIndex),
        count: duplicatedElements.length
      }));
    } catch (error) {
      ctx.showNotice(error);
    }
  }


  return { showObjectContextMenu, moveSelectionToLayer, removeSelectedObject, copySelectedObjects, pasteCopiedObjects, duplicateSelectedObject, duplicateLayer };
}
