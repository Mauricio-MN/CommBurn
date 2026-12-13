// App shell: interface locale, reading the document from fields, history
// commits and the saved-state badge. State stays in app.js via ctx.
import { clearNumberFieldError, showNumberFieldError, validateNumberField } from "./field-validation.js";
import { createDocument } from "../core/document.js";
import { translateDom } from "./dom-i18n.js";

export function createAppShell(ctx) {
  function applyInterfaceLocale() {
    document.documentElement.lang = ctx.i18n.locale;
    document.title = ctx.i18n.t("app.title");
    translateDom(document, ctx.i18n);
    ctx.languageSelect.value = ctx.i18n.locale;
    if (!ctx.projectNameIsUserValue) ctx.projectNameInput.value = ctx.i18n.t("app.unsavedProject");
    renderSaveState();
    ctx.toolbar.setTranslator(ctx.i18n.t);
    ctx.layersPanel?.setTranslator(ctx.i18n.t);
    ctx.renderDocumentTabs();
    ctx.renderActiveToolStatus();
    ctx.renderSelectionStatus();
    ctx.renderInspectorLocale();
    ctx.renderLayersForLocale();
    ctx.updateMachineControls();
    ctx.renderMachineState();
  }

  function readDocument() {
    return createDocument({
      widthMm: Number(ctx.widthInput.value),
      heightMm: Number(ctx.heightInput.value),
      origin: ctx.readOrigin(),
      layers: ctx.currentDocument.layers,
      elements: ctx.currentDocument.elements
    });
  }

  for (const input of document.querySelectorAll('input[type="number"]:not([data-layer-property])')) {
    input.addEventListener("input", () => {
      const result = validateNumberField(input);
      if (result.valid) clearNumberFieldError(input);
      else if (input.getAttribute("aria-invalid") === "true") showNumberFieldError(input, result, ctx.i18n.t);
    });
  }

  function commitHistory() {
    if (ctx.presentationActive) return;
    ctx.history.push(ctx.currentDocument);
    renderSaveState();
  }

  function hasUnsavedProjects() {
    return ctx.documentTabs.some((tab) => {
      const isActive = tab.id === ctx.activeDocumentTabId;
      const tabHistory = isActive ? ctx.history : tab.state?.history;
      const tabDocument = isActive ? ctx.currentDocument : tab.state?.document;
      return Boolean(tabHistory?.isDirty() && tabDocument?.elements?.length);
    });
  }

  function renderSaveState() {
    const dirty = ctx.history.isDirty();
    ctx.saveStateBadge.dataset.savedState = dirty ? "unsaved" : "saved";
    ctx.saveStateBadge.textContent = ctx.i18n.t(dirty ? "ui.canvas.unsavedBadge" : "ui.canvas.savedBadge");
    globalThis.commburnDesktop?.setUnsavedChanges?.({
      dirty: hasUnsavedProjects(),
      message: ctx.i18n.t("ui.unsaved.message"),
      leave: ctx.i18n.t("ui.unsaved.leave"),
      stay: ctx.i18n.t("ui.unsaved.stay")
    });
  }

  window.addEventListener("beforeunload", (event) => {
    if (!hasUnsavedProjects()) return;
    event.preventDefault();
    event.returnValue = "";
  });


  return { applyInterfaceLocale, readDocument, commitHistory, hasUnsavedProjects, renderSaveState };
}
