// Inspector field wiring, quick properties and new-document reset.
// Document state stays in app.js and is accessed through ctx.
import { ADJUSTABLE_PROPERTIES, computeAdjustedUpdates } from "../core/property-adjust.js";
import { clearNumberFieldError, showNumberFieldError, validateNumberField } from "./field-validation.js";
import { createDocument } from "../core/document.js";

export function createInspectorFields(ctx) {
  function openPathEditor() {
    const selected = ctx.currentDocument.elements.find((element) => element.id === ctx.selectedId);
    if (!selected || selected.type !== "path") {
      ctx.showNotice("Selecione um traçado vetorial editável.");
      return;
    }
    try {
      ctx.pathEditor.open(selected.pathData, selected.widthMm, selected.heightMm, (pathData, widthMm, heightMm) => {
        try {
          const elements = ctx.currentDocument.elements.map((element) =>
            element.id === selected.id ? { ...element, pathData, widthMm, heightMm } : element
          );
          ctx.currentDocument = createDocument({ ...ctx.currentDocument, elements });
          ctx.syncInspector();
          ctx.renderPreview();
          ctx.commitHistory();
        } catch (error) {
          ctx.showNotice(error);
          return false;
        }
      });
    } catch (error) {
      ctx.showNotice(error);
    }
  }

  function newDocument() {
    ctx.projectNameInput.value = ctx.i18n.t("app.unsavedProject");
    ctx.projectNameIsUserValue = false;
    ctx.currentDocument = createDocument({ widthMm: 180, heightMm: 120 });
      ctx.generatedLayerNames.clear();
      ctx.generatedLayerNames.set(ctx.currentDocument.layers[0].id, { kind: "engraving" });
    ctx.activeLayerId = ctx.currentDocument.layers[0].id;
    ctx.widthInput.value = "180";
    ctx.heightInput.value = "120";
    ctx.setOrigin({ corner: "top-left", flipX: false, flipY: false });
    ctx.applyPlacementControls(ctx.DEFAULT_PLACEMENT);
    ctx.selectedId = null;
    ctx.selectedIds = [];
    ctx.textInput.value = "";
    ctx.currentDocument = ctx.readDocument();
    ctx.syncInspector();
    ctx.renderPreview();
    ctx.history.markUnsaved();
    ctx.commitHistory();
    ctx.showNotice("Novo trabalho criado.");
  }

  function renderDocumentFields(commit = false) {
    for (const input of [ctx.widthInput, ctx.heightInput]) {
      const result = validateNumberField(input);
      if (!result.valid) {
        showNumberFieldError(input, result, ctx.i18n.t);
        input.focus({ preventScroll: true });
        return;
      }
      clearNumberFieldError(input);
    }
    ctx.renderPreview();
    if (commit) ctx.commitHistory();
  }

  for (const input of [ctx.widthInput, ctx.heightInput]) {
    input.addEventListener("input", () => renderDocumentFields());
    input.addEventListener("change", () => renderDocumentFields(true));
  }
  for (const input of [ctx.originInput, ctx.flipXInput, ctx.flipYInput]) {
    input.addEventListener("change", () => {
      ctx.renderPreview();
      ctx.commitHistory();
      ctx.updateMachineControls();
    });
  }

  // "set" shows the primary selection's value; "relative" starts each delta at 0.
  function syncQuickProperties() {
    const panel = ctx.byId("quick-properties");
    const primary = ctx.currentDocument.elements.find((element) => element.id === ctx.selectedId);
    panel.hidden = ctx.selectedIds.length === 0 || !primary;
    if (panel.hidden) return;
    const locked = ctx.currentDocument.layers.find((layer) => layer.id === primary.layerId)?.locked ?? false;
    for (const input of panel.querySelectorAll("[data-quick-property]")) {
      const property = input.dataset.quickProperty;
      const mode = panel.querySelector(`[data-quick-mode="${property}"]`).value;
      input.value = mode === "set" ? primary[property] ?? "" : 0;
      input.disabled = locked;
      panel.querySelector(`[data-quick-mode="${property}"]`).disabled = locked;
    }
  }

  function applyQuickProperty(input) {
    const panel = ctx.byId("quick-properties");
    const property = input.dataset.quickProperty;
    const mode = panel.querySelector(`[data-quick-mode="${property}"]`).value;
    const minimum = mode === "set" ? ADJUSTABLE_PROPERTIES[property].minimum : -Infinity;
    const value = ctx.numberFrom(input, property, minimum);
    ctx.updateMany(computeAdjustedUpdates(ctx.currentDocument.elements, ctx.selectedIds, { property, mode, value }));
    syncQuickProperties();
  }

  for (const input of ctx.byId("quick-properties").querySelectorAll("[data-quick-property]")) {
    input.addEventListener("change", () => {
      try {
        applyQuickProperty(input);
      } catch (error) {
        ctx.showNotice(error);
      }
    });
  }

  for (const select of ctx.byId("quick-properties").querySelectorAll("[data-quick-mode]")) {
    select.addEventListener("change", () => syncQuickProperties());
  }

  function updateSelectedFromInput(input) {
    const numericProperties = {
      "object-x": ["xMm", -Infinity],
      "object-y": ["yMm", -Infinity],
      "object-width": ["widthMm", 0],
      "object-height": ["heightMm", 0],
      "object-rotation": ["rotationDeg", -Infinity],
      "object-skew-x": ["skewXDeg", -79],
      "object-skew-y": ["skewYDeg", -79]
    };
    if (numericProperties[input.id]) {
      const [property, minimum] = numericProperties[input.id];
      const value = ctx.numberFrom(input, property, minimum);
      const patch = { [property]: value };
      const current = ctx.currentDocument.elements.find((element) => element.id === ctx.selectedId);
      const other = property === "widthMm" ? "heightMm" : "widthMm";
      if (ctx.byId("object-lock-ratio").checked && current && ["widthMm", "heightMm"].includes(property)
        && current.widthMm > 0 && current.heightMm > 0 && value > 0) {
        patch[other] = current[other] * value / current[property];
      }
      // Resizing a raster image stretches it to the new box instead of centring it with empty margins.
      if (current?.type === "image" && ["widthMm", "heightMm"].includes(property)) patch.preserveAspectRatio = "none";
      ctx.updateSelected(patch);
    } else if (input.id === "object-text") {
      ctx.updateSelected({ text: input.value }, true, false);
    } else if (input.id === "object-font") {
      ctx.updateSelected({ fontFamily: ctx.normalizeFontFamily(input.value) });
    } else if (input.id === "object-font-bold" || input.id === "object-font-italic") {
      ctx.updateSelected(input.id === "object-font-bold"
        ? { fontWeight: input.checked ? "bold" : "normal" }
        : { fontStyle: input.checked ? "italic" : "normal" });
    }
  }

  for (const input of ctx.byId("object-inspector").querySelectorAll("input, textarea, select")) {
    input.addEventListener(input.matches("textarea") && input.id === "object-text" ? "input" : "change", () => {
      try {
        updateSelectedFromInput(input);
      } catch (error) {
        ctx.showNotice(error);
      }
    });
  }

  ctx.byId("new-shape-type").addEventListener("change", () => {
    const lineSelected = ctx.byId("new-shape-type").value === "line";
    ctx.byId("new-shape-width").min = lineSelected ? "0" : "0.1";
    ctx.byId("new-shape-height").min = lineSelected ? "0" : "0.1";
    ctx.byId("shape-help").textContent = lineSelected
      ? "A linha pode ter altura ou largura zero, mas não ambas."
      : "Largura e altura devem ser maiores que zero.";
  });

  ctx.byId("orientation").addEventListener("click", () => {
    [ctx.widthInput.value, ctx.heightInput.value] = [ctx.heightInput.value, ctx.widthInput.value];
    ctx.renderPreview();
    ctx.commitHistory();
  });
  ctx.byId("add-text").addEventListener("click", () => {
    try { ctx.addText(); } catch (error) { ctx.showNotice(error); }
  });
  ctx.byId("add-shape").addEventListener("click", () => {
    try { ctx.addShape(); } catch (error) { ctx.showNotice(error); }
  });
  ctx.removeButton.addEventListener("click", () => ctx.removeSelectedObject());
  ctx.byId("duplicate-selection").addEventListener("click", () => ctx.duplicateSelectedObject());

  function revealInspector() {
    const inspector = ctx.byId("object-inspector");
    if (inspector.hidden) return;
    inspector.scrollIntoView({ behavior: "smooth", block: "start" });
  }


  return { openPathEditor, newDocument, renderDocumentFields, syncQuickProperties, updateSelectedFromInput, revealInspector };
}
