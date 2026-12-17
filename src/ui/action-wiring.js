// Top-level action wiring: language, file actions and presentation buttons.
// Machine connection/jog/job handlers stay in app.js for now.
import { installTooltips } from "./tooltips.js";

export function createActionWiring(ctx) {
  installTooltips();
  ctx.projectNameInput.addEventListener("input", () => {
    ctx.projectNameIsUserValue = true;
  });
  ctx.languageSelect.addEventListener("change", () => {
    ctx.i18n.setLocale(ctx.languageSelect.value);
    try { localStorage.setItem("commburn.locale", ctx.i18n.locale); } catch {}
    ctx.applyInterfaceLocale();
  });
  ctx.applyInterfaceLocale();
  new ResizeObserver(() => {
    ctx.resizeBoard();
    ctx.rasterPreview.updateSelectionScale();
  }).observe(ctx.stage);

  for (const button of document.querySelectorAll('[data-action="new"]')) button.addEventListener("click", ctx.addDocumentTab);
  for (const button of document.querySelectorAll('[data-action="import-svg"]')) {
    button.addEventListener("click", () => ctx.byId("svg-file-input").click());
  }
  ctx.byId("svg-file-input").addEventListener("change", async (event) => {
    try {
      const file = event.target.files[0];
      if (!file) return;
      if (file?.type === "image/svg+xml" || file?.name.toLowerCase().endsWith(".svg")) {
        await ctx.importSvgFile(file);
      } else if (file?.type === "application/json" || /\.(?:cbj|json)$/i.test(file?.name ?? "")) {
        await ctx.importProjectFile(file);
      } else {
        await ctx.openImageEditor(file);
      }
    } catch (error) {
      ctx.showNotice(error);
    } finally {
      event.target.value = "";
    }
  });
  const desktop = globalThis.commburnDesktop;
  if (desktop?.takeOpenedProjectFiles) {
    const openDesktopProjectFiles = async () => {
      for (const entry of await desktop.takeOpenedProjectFiles()) {
        if (entry.error) {
          ctx.showNotice(entry.error);
          continue;
        }
        try {
          // Unsaved work stays in its tab; the opened project gets a new one.
          const hasWork = ctx.history.isDirty() || ctx.currentDocument.elements.length > 0;
          const tabCount = ctx.documentTabs.length;
          if (hasWork) {
            ctx.addDocumentTab();
            if (ctx.documentTabs.length === tabCount) continue;
          }
          await ctx.importProjectFile({ name: entry.name, size: entry.size, text: async () => entry.contents }, { filePath: entry.filePath });
        } catch (error) {
          ctx.showNotice(error);
        }
      }
    };
    desktop.onOpenedProjectFiles(() => { openDesktopProjectFiles().catch((error) => ctx.showNotice(error)); });
    void openDesktopProjectFiles();
  }
  for (const button of document.querySelectorAll('[data-action="export"]')) button.addEventListener("click", () => {
    try { ctx.exportSvg(); } catch (error) { ctx.showNotice(error); }
  });
  for (const button of document.querySelectorAll('[data-action="export-project"], [data-action="save-project"]')) button.addEventListener("click", () => {
    ctx.saveProject().catch((error) => ctx.showNotice(error));
  });
  for (const button of document.querySelectorAll('[data-action="save-project-as"]')) button.addEventListener("click", () => {
    ctx.saveProject({ saveAs: true }).catch((error) => ctx.showNotice(error));
  });
  for (const button of document.querySelectorAll('[data-action="preview-machine"]')) {
    button.addEventListener("click", ctx.showMachinePreview);
  }
  ctx.byId("preview-machine-job").addEventListener("click", ctx.showMachinePreview);
  for (const button of document.querySelectorAll('[data-action="export-gcode"]')) {
    button.addEventListener("click", async () => {
      try { await ctx.exportGcode(); } catch (error) {
        ctx.showNotice(error instanceof ctx.FieldValidationError
          ? error
          : `Não foi possível exportar G-code: ${ctx.formatError(error)}`);
      }
    });
  }
  ctx.byId("machine-preview-dialog").querySelector(".dialog-close").addEventListener("click", () => ctx.byId("machine-preview-dialog").close());
  ctx.byId("start-presentation").addEventListener("click", ctx.beginPresentation);
  ctx.byId("presentation-exit").addEventListener("click", ctx.finishPresentation);
  ctx.byId("presentation-restart").addEventListener("click", ctx.restartPresentation);
  ctx.byId("presentation-toggle").addEventListener("click", ctx.togglePresentationPlayback);
  ctx.byId("machine-preview-dialog").addEventListener("close", () => {
    if (ctx.presentationInternalClose) {
      ctx.presentationInternalClose = false;
    } else if (ctx.presentationActive) {
      ctx.finishPresentation();
    }
  });
  document.addEventListener("keydown", (event) => {
    if (!ctx.presentationActive || event.target.closest?.("#presentation-card")) return;
    if (event.key === "Tab" || event.key === "Shift" || event.key === "Enter" || event.key === " ") return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.key === "Escape") ctx.finishPresentation();
  }, true);

  return {  };
}
