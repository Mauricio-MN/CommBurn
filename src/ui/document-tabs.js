// Document tabs: per-tab document, history, selection and job placement.
// Machine settings stay global in app.js; tab state is captured/restored here.
import { DocumentHistory } from "./history.js";
import { createDocument } from "../core/document.js";

export function createDocumentTabs(ctx) {
  function restoreDocument(snapshot) {
    ctx.currentDocument = createDocument(snapshot);
    ctx.widthInput.value = ctx.currentDocument.widthMm;
    ctx.heightInput.value = ctx.currentDocument.heightMm;
    ctx.setOrigin(ctx.currentDocument.origin);
    if (!ctx.currentDocument.layers.some((layer) => layer.id === ctx.activeLayerId)) ctx.activeLayerId = ctx.currentDocument.layers[0].id;
    ctx.selectedIds = ctx.selectedIds.filter((id) => ctx.currentDocument.elements.some((element) => element.id === id));
    ctx.selectedId = ctx.selectedIds.at(-1) ?? null;
    ctx.syncInspector();
    ctx.renderPreview();
    ctx.renderSaveState();
  }

  // Job placement belongs to each tab; machine settings such as the S-max stay global.
  const DEFAULT_PLACEMENT = Object.freeze({ startMode: "absolute", startAnchor: "top-left", workSystem: "", imageMode: "grayscale" });

  function readPlacementControls() {
    return {
      startMode: ctx.byId("start-mode").value,
      startAnchor: ctx.startAnchorInput.value,
      workSystem: ctx.byId("work-system").value,
      imageMode: ctx.byId("image-mode").value
    };
  }

  function applyPlacementControls(placement) {
    ctx.byId("start-mode").value = placement.startMode;
    ctx.setStartAnchor(placement.startAnchor);
    ctx.byId("work-system").value = placement.workSystem;
    ctx.byId("image-mode").value = placement.imageMode;
    ctx.byId("start-anchor-field").hidden = placement.startMode !== "head";
  }

  function captureDocumentTabState() {
    return {
      document: ctx.currentDocument,
      history: ctx.history,
      layerNames: [...ctx.generatedLayerNames],
      activeLayerId: ctx.activeLayerId,
      selectedIds: [...ctx.selectedIds],
      projectName: ctx.projectNameInput.value,
      projectNameIsUserValue: ctx.projectNameIsUserValue,
      placement: readPlacementControls()
    };
  }

  function applyDocumentTabState(state) {
    ctx.history = state.history;
    ctx.generatedLayerNames.clear();
    for (const [id, value] of state.layerNames) ctx.generatedLayerNames.set(id, value);
    ctx.activeLayerId = state.activeLayerId;
    ctx.selectedIds = [...state.selectedIds];
    ctx.projectNameInput.value = state.projectName;
    ctx.projectNameIsUserValue = state.projectNameIsUserValue;
    applyPlacementControls(state.placement);
    restoreDocument(state.document);
    ctx.renderLayers();
  }

  function documentTabsBusy({ allowMachineBusy = false } = {}) {
    if ((!allowMachineBusy && ctx.machineBusy) || ctx.presentationActive) {
      ctx.showNotice(ctx.i18n.t("ui.tabs.busy"));
      return true;
    }
    return false;
  }

  function switchDocumentTab(id) {
    if (id === ctx.activeDocumentTabId || documentTabsBusy({ allowMachineBusy: true })) return;
    const target = ctx.documentTabs.find((tab) => tab.id === id);
    ctx.documentTabs.find((tab) => tab.id === ctx.activeDocumentTabId).state = captureDocumentTabState();
    ctx.activeDocumentTabId = id;
    applyDocumentTabState(target.state);
    renderDocumentTabs();
  }

  function addDocumentTab() {
    if (documentTabsBusy({ allowMachineBusy: true })) return;
    ctx.documentTabs.find((tab) => tab.id === ctx.activeDocumentTabId).state = captureDocumentTabState();
    ctx.documentTabSequence += 1;
    ctx.documentTabs.push({ id: `tab-${ctx.documentTabSequence}`, state: null });
    ctx.activeDocumentTabId = `tab-${ctx.documentTabSequence}`;
    ctx.history = new DocumentHistory(createDocument({ widthMm: 180, heightMm: 120 }));
    ctx.newDocument();
    renderDocumentTabs();
  }

  function closeDocumentTab(id) {
    if (ctx.documentTabs.length === 1 || documentTabsBusy()) return;
    const index = ctx.documentTabs.findIndex((tab) => tab.id === id);
    const isActive = id === ctx.activeDocumentTabId;
    const state = isActive ? captureDocumentTabState() : ctx.documentTabs[index].state;
    if (state.document.elements.length > 0 && !window.confirm(ctx.i18n.t("ui.tabs.closeConfirm"))) return;
    ctx.documentTabs.splice(index, 1);
    if (isActive) {
      const next = ctx.documentTabs[Math.max(0, index - 1)];
      ctx.activeDocumentTabId = next.id;
      applyDocumentTabState(next.state);
    }
    renderDocumentTabs();
  }

  const documentTabsElement = ctx.byId("document-tabs");

  function renderDocumentTabs() {
    const tabNodes = ctx.documentTabs.map((tab) => {
      const isActive = tab.id === ctx.activeDocumentTabId;
      const label = isActive ? ctx.projectNameInput.value : tab.state.projectName;
      const wrapper = document.createElement("div");
      wrapper.className = `document-tab${isActive ? " is-active" : ""}`;
      const select = document.createElement("button");
      select.type = "button";
      select.className = "document-tab-select";
      select.dataset.tabId = tab.id;
      select.setAttribute("aria-pressed", String(isActive));
      select.textContent = label;
      wrapper.append(select);
      if (ctx.documentTabs.length > 1) {
        const close = document.createElement("button");
        close.type = "button";
        close.className = "document-tab-close";
        close.dataset.closeTabId = tab.id;
        close.setAttribute("aria-label", ctx.i18n.t("ui.tabs.close", { name: label }));
        close.textContent = "×";
        wrapper.append(close);
      }
      return wrapper;
    });
    const addButton = document.createElement("button");
    addButton.type = "button";
    addButton.className = "document-tab-add";
    addButton.id = "add-document-tab";
    addButton.textContent = ctx.i18n.t("ui.tabs.new");
    documentTabsElement.replaceChildren(...tabNodes, addButton);
  }

  documentTabsElement.addEventListener("click", (event) => {
    const closeId = event.target.closest("[data-close-tab-id]")?.dataset.closeTabId;
    if (closeId) return closeDocumentTab(closeId);
    const selectId = event.target.closest("[data-tab-id]")?.dataset.tabId;
    if (selectId) return switchDocumentTab(selectId);
    if (event.target.closest("#add-document-tab")) addDocumentTab();
  });
  ctx.projectNameInput.addEventListener("input", () => renderDocumentTabs());


  return { restoreDocument, DEFAULT_PLACEMENT, readPlacementControls, applyPlacementControls, switchDocumentTab, addDocumentTab, closeDocumentTab, renderDocumentTabs };
}
