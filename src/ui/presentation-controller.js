// Guided presentation mode: scripted steps over the real editor controls.
// Editor/document state stays in app.js and is accessed through ctx; the demo
// never sends machine commands and restores the previous state on exit.
import { PRESENTATION_STEPS, createPresentationDocument, createPresentationSimulationDocument } from "./presentation.js";
import { createMachinePlayback } from "./machine-preview.js";
import { planGrblJob } from "../core/document.js";

export function createPresentationController(ctx) {
  function presentationUi() {
    return {
      card: ctx.byId("presentation-card"),
      cursor: ctx.byId("presentation-cursor"),
      dialog: ctx.byId("machine-preview-dialog")
    };
  }

  function movePresentationUi(parent) {
    const { card, cursor } = presentationUi();
    parent.append(card, cursor);
  }

  function setPresentationInput(input, value) {
    input.value = String(value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function setPresentationStep(index, title, description, total = PRESENTATION_STEPS.length) {
    ctx.byId("presentation-step-count").textContent = `${index} / ${total}`;
    ctx.byId("presentation-step-label").textContent = ctx.i18n.t("ui.presentation.label");
    ctx.byId("presentation-title").textContent = title;
    ctx.byId("presentation-description").textContent = description;
    ctx.byId("presentation-progress").max = total;
    ctx.byId("presentation-progress").value = index;
  }

  function presentationCurrent(run) {
    return ctx.presentationActive && run === ctx.presentationRun;
  }

  function waitPresentation(milliseconds, run) {
    return new Promise((resolve) => {
      let remaining = milliseconds;
      const interval = setInterval(() => {
        if (!presentationCurrent(run)) {
          clearInterval(interval);
          resolve(false);
        } else if (!ctx.presentationPaused) {
          remaining -= 40;
          if (remaining <= 0) {
            clearInterval(interval);
            resolve(true);
          }
        }
      }, 40);
    });
  }

  async function movePresentationCursor(target, run) {
    if (!target) throw new RangeError("O alvo da etapa da apresentação não existe.");
    if (!presentationCurrent(run)) return false;
    target.scrollIntoView({ block: "center", behavior: "auto" });
    ctx.presentationTarget?.classList.remove("presentation-target");
    ctx.presentationTarget = target;
    target.classList.add("presentation-target");
    const bounds = target.getBoundingClientRect();
    const { cursor } = presentationUi();
    cursor.style.left = `${bounds.left + Math.min(bounds.width / 2, 30) - 3}px`;
    cursor.style.top = `${bounds.top + Math.min(bounds.height / 2, 20) - 2}px`;
    if (!await waitPresentation(650, run)) return false;
    cursor.classList.add("is-clicking");
    const clicked = await waitPresentation(180, run);
    cursor.classList.remove("is-clicking");
    return clicked;
  }

  function savePresentationState() {
    return {
      currentDocument: ctx.currentDocument,
      selectedId: ctx.selectedId,
      selectedIds: [...ctx.selectedIds],
      activeLayerId: ctx.activeLayerId,
      nextId: ctx.nextId,
      activeTool: ctx.activeTool,
      values: {
        width: ctx.widthInput.value,
        height: ctx.heightInput.value,
        origin: ctx.readOrigin(),
        text: ctx.textInput.value,
        fontFamily: ctx.normalizeFontFamily(ctx.fontFamilyInput.value),
        fontBold: ctx.byId("new-font-bold").checked,
        fontItalic: ctx.byId("new-font-italic").checked,
        newX: ctx.byId("new-x").value,
        newY: ctx.byId("new-y").value,
        shapeType: ctx.byId("new-shape-type").value,
        shapeWidth: ctx.byId("new-shape-width").value,
        shapeHeight: ctx.byId("new-shape-height").value
      },
      machineSimulationPlan: ctx.machineSimulationPlan,
      machineSimulationDocument: ctx.machineSimulationDocument,
      machineSimulationPlayback: ctx.machineSimulationPlayback,
      machineSimulationCompletedLines: ctx.machineSimulationCompletedLines,
      machineSimulationCanvasSize: ctx.machineSimulationCanvasSize,
      scroll: {
        windowX: window.scrollX,
        windowY: window.scrollY,
        containers: [...document.querySelectorAll(".sidebar, .stage, #machine-preview-dialog")]
          .map((element) => ({ element, left: element.scrollLeft, top: element.scrollTop }))
      }
    };
  }

  function restorePresentationState() {
    const saved = ctx.presentationSnapshot;
    if (!saved) return;
    ctx.currentDocument = saved.currentDocument;
    ctx.selectedId = saved.selectedId;
    ctx.selectedIds = saved.selectedIds;
    ctx.activeLayerId = saved.activeLayerId;
    ctx.nextId = saved.nextId;
    ctx.widthInput.value = saved.values.width;
    ctx.heightInput.value = saved.values.height;
    ctx.setOrigin(saved.values.origin);
    ctx.textInput.value = saved.values.text;
    ctx.fontFamilyInput.value = saved.values.fontFamily;
    ctx.byId("new-font-bold").checked = saved.values.fontBold;
    ctx.byId("new-font-italic").checked = saved.values.fontItalic;
    ctx.fontSizeInput.value = saved.values.fontSize;
    ctx.byId("new-x").value = saved.values.newX;
    ctx.byId("new-y").value = saved.values.newY;
    ctx.byId("new-shape-type").value = saved.values.shapeType;
    ctx.byId("new-shape-type").dispatchEvent(new Event("change", { bubbles: true }));
    ctx.byId("new-shape-width").value = saved.values.shapeWidth;
    ctx.byId("new-shape-height").value = saved.values.shapeHeight;
    ctx.machineSimulationPlan = saved.machineSimulationPlan;
    ctx.machineSimulationDocument = saved.machineSimulationDocument;
    ctx.machineSimulationPlayback = saved.machineSimulationPlayback;
    ctx.machineSimulationCompletedLines = saved.machineSimulationCompletedLines;
    ctx.machineSimulationCanvasSize = saved.machineSimulationCanvasSize;
    ctx.toolbar.setTool(saved.activeTool);
    ctx.syncInspector();
    ctx.renderPreview();
    window.scrollTo(saved.scroll.windowX, saved.scroll.windowY);
    for (const position of saved.scroll.containers) {
      if (!position.element.isConnected) continue;
      position.element.scrollLeft = position.left;
      position.element.scrollTop = position.top;
    }
    ctx.presentationSnapshot = null;
  }

  function finishPresentation() {
    if (!ctx.presentationActive) return;
    ctx.presentationRun += 1;
    ctx.presentationActive = false;
    ctx.presentationPaused = false;
    document.body.classList.remove("presentation-active");
    document.documentElement.classList.remove("presentation-active");
    const { card, cursor, dialog } = presentationUi();
    ctx.presentationTarget?.classList.remove("presentation-target");
    ctx.presentationTarget = null;
    setPresentationSubstepText("");
    movePresentationUi(document.body);
    card.hidden = true;
    cursor.hidden = true;
    if (dialog.open) {
      ctx.presentationInternalClose = true;
      dialog.close();
    }
    restorePresentationState();
  }

  function resetPresentationDemo() {
    const { card, dialog } = presentationUi();
    if (dialog.open) {
      ctx.presentationInternalClose = true;
      dialog.close();
    }
    movePresentationUi(document.body);
    card.hidden = false;
    presentationUi().cursor.hidden = false;
    ctx.presentationTarget?.classList.remove("presentation-target");
    ctx.presentationTarget = null;
    presentationUi().cursor.classList.remove("is-clicking");
    setPresentationSubstepText("");
    ctx.currentDocument = createPresentationDocument();
    ctx.selectedId = null;
    ctx.selectedIds = [];
    ctx.activeLayerId = ctx.currentDocument.layers[0].id;
    ctx.nextId = 1;
    ctx.toolbar.setTool("select");
    ctx.widthInput.value = String(ctx.currentDocument.widthMm);
    ctx.heightInput.value = String(ctx.currentDocument.heightMm);
    ctx.setOrigin(ctx.currentDocument.origin);
    ctx.syncInspector();
    ctx.renderPreview();
  }

  async function animatePresentationSimulation(run) {
    const timing = createMachinePlayback(ctx.machineSimulationPlan).timing;
    const totalLines = createMachinePlayback(ctx.machineSimulationPlan).totalLines;
    const durationMs = 5200;
    let elapsed = 0;
    while (elapsed < durationMs && presentationCurrent(run)) {
      if (!await waitPresentation(50, run)) return;
      if (ctx.presentationPaused) continue;
      elapsed += 50;
      const completed = Math.min(totalLines, timing.lineAtSeconds(timing.totalSeconds * elapsed / durationMs));
      ctx.renderMachineSimulationProgress(completed, totalLines, "running");
    }
    if (presentationCurrent(run)) ctx.renderMachineSimulationProgress(totalLines, totalLines, "complete");
  }

  function presentationFieldName(target) {
    const label = target.closest("label");
    if (label) return label.childNodes[0]?.textContent.trim() || target.id;
    return target.textContent.trim() || target.id;
  }

  function setPresentationSubstepText(text) {
    const line = ctx.byId("presentation-substep");
    line.textContent = text;
    line.hidden = !text;
  }

  function setPresentationSubstep(item, target) {
    const text = item.kind === "simulate"
      ? ctx.i18n.t("ui.presentation.substeps.simulate")
      : ctx.i18n.t(`ui.presentation.substeps.${item.kind}`, { field: presentationFieldName(target) });
    setPresentationSubstepText(text);
  }

  async function typePresentationValue(input, value, run) {
    input.focus({ preventScroll: true });
    input.value = "";
    for (const character of String(value)) {
      input.value += character;
      if (!await waitPresentation(110, run)) return false;
    }
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    return presentationCurrent(run);
  }

  async function simulatePresentationJob(run) {
    const simulationDocument = createPresentationSimulationDocument(ctx.readDocument());
    const plan = planGrblJob(simulationDocument, { maxSpindleSpeed: ctx.SIMULATOR_MAX_SPINDLE_SPEED });
    ctx.showMachineSimulation(plan, simulationDocument, createMachinePlayback(plan).totalLines);
    movePresentationUi(ctx.byId("machine-preview-dialog"));
    await animatePresentationSimulation(run);
    return presentationCurrent(run);
  }

  async function performPresentationSubstep(item, target, run) {
    if (item.kind === "type") return typePresentationValue(target, item.value, run);
    if (item.kind === "choose") {
      setPresentationInput(target, item.value);
      return presentationCurrent(run);
    }
    if (item.kind === "click") {
      target.click();
      if (target.id === "preview-machine-job") movePresentationUi(ctx.byId("machine-preview-dialog"));
      return presentationCurrent(run);
    }
    if (item.kind === "simulate") return simulatePresentationJob(run);
    throw new RangeError(`Ação de apresentação desconhecida: ${item.kind}`);
  }

  async function runPresentation(run) {
    const { card } = presentationUi();
    card.hidden = false;
    ctx.byId("presentation-toggle").hidden = false;
    ctx.byId("presentation-restart").hidden = true;
    for (const [index, step] of PRESENTATION_STEPS.entries()) {
      const title = ctx.i18n.t(`ui.presentation.steps.${step.key}.title`);
      const description = ctx.i18n.t(`ui.presentation.steps.${step.key}.description`);
      setPresentationStep(index + 1, title, description);
      try {
        for (const item of step.substeps) {
          const target = document.querySelector(item.target);
          if (!target) throw new RangeError(`O alvo da apresentação não existe: ${item.target}`);
          setPresentationSubstep(item, target);
          if (!await movePresentationCursor(target, run)) return;
          if (!await performPresentationSubstep(item, target, run)) return;
        }
      } catch (error) {
        ctx.showNotice(ctx.i18n.t("ui.presentation.failure", { error: ctx.formatError(error) }));
        finishPresentation();
        return;
      }
      if (!presentationCurrent(run)) return;
      if (index < PRESENTATION_STEPS.length - 1 && !await waitPresentation(500, run)) return;
    }
    if (!presentationCurrent(run)) return;
    setPresentationStep(
      PRESENTATION_STEPS.length,
      ctx.i18n.t("ui.presentation.completeTitle"),
      ctx.i18n.t("ui.presentation.completeDescription")
    );
    ctx.byId("presentation-step-label").textContent = ctx.i18n.t("ui.presentation.completeLabel");
    ctx.byId("presentation-toggle").hidden = true;
    ctx.byId("presentation-restart").hidden = false;
  }

  function beginPresentation() {
    if (ctx.machineBusy) {
      ctx.showNotice(ctx.i18n.t("ui.presentation.busy"));
      return;
    }
    if (ctx.presentationActive) return;
    ctx.presentationSnapshot = savePresentationState();
    ctx.presentationActive = true;
    ctx.presentationPaused = false;
    ctx.presentationRun += 1;
    const run = ctx.presentationRun;
    document.body.classList.add("presentation-active");
    document.documentElement.classList.add("presentation-active");
    resetPresentationDemo();
    setPresentationPauseLabel(false);
    void runPresentation(run);
  }

  function restartPresentation() {
    if (!ctx.presentationActive) return;
    ctx.presentationRun += 1;
    const run = ctx.presentationRun;
    ctx.presentationPaused = false;
    resetPresentationDemo();
    setPresentationPauseLabel(false);
    void runPresentation(run);
  }

  function setPresentationPauseLabel(paused) {
    ctx.presentationPaused = paused;
    const button = ctx.byId("presentation-toggle");
    button.textContent = ctx.i18n.t(paused ? "ui.presentation.resume" : "ui.presentation.pause");
    button.setAttribute("aria-pressed", String(!paused));
  }

  function togglePresentationPlayback() {
    setPresentationPauseLabel(!ctx.presentationPaused);
  }


  return { setPresentationStep, savePresentationState, restorePresentationState, finishPresentation, beginPresentation, restartPresentation, togglePresentationPlayback };
}
