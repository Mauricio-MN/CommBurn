// Creating text/shapes and importing/exporting documents (SVG and CommBurn project files).
// Document state stays in app.js and is accessed through ctx.
import { createDocument, renderSvg } from "../core/document.js";
import { fitImportedToTable, importSvgTree, nextImportIdPrefix, validateSvgSource } from "../core/svg-import.js";
import { clearFontAvailability, missingFontNoticeText } from "../font-availability.js";
import { moveImagesToLayer } from "../core/image-layers.js";
import { inspectProjectSource, MAX_PROJECT_BYTES, parseProject, serializeProject } from "../core/project.js";
import { prepareSystemOutlineFonts } from "./system-outline-fonts.js";

async function hasWritePermission(handle) {
  const mode = { mode: "readwrite" };
  if (await handle.queryPermission(mode) === "granted") return true;
  return await handle.requestPermission(mode) === "granted";
}

export function createDocumentIo(ctx) {
  function addText() {
    const baseDocument = ctx.readDocument();
    const layer = baseDocument.layers.find((candidate) => candidate.id === ctx.activeLayerId);
    if (!layer || layer.locked) throw new Error("Selecione uma camada desbloqueada para adicionar objetos.");
    const element = {
      id: `texto-${ctx.nextId++}`,
      type: "text",
      text: ctx.textInput.value || "Seu texto",
      fontFamily: ctx.normalizeFontFamily(ctx.fontFamilyInput.value),
      fontWeight: ctx.byId("new-font-bold").checked ? "bold" : "normal",
      fontStyle: ctx.byId("new-font-italic").checked ? "italic" : "normal",
      xMm: ctx.numberFrom(ctx.byId("new-x"), "Posição X"),
      yMm: ctx.numberFrom(ctx.byId("new-y"), "Posição Y"),
      fontSizeMm: ctx.numberFrom(ctx.fontSizeInput, "Tamanho do texto", Number.MIN_VALUE),
      rotationDeg: 0,
      skewXDeg: 0,
      skewYDeg: 0,
      layerId: ctx.activeLayerId
    };
    ctx.currentDocument = createDocument({ ...baseDocument, elements: [...baseDocument.elements, element] });
    ctx.selectedIds = [element.id];
    ctx.selectedId = element.id;
    ctx.syncInspector();
    ctx.renderPreview();
    ctx.commitHistory();
  }

  function addShape() {
    const baseDocument = ctx.readDocument();
    const layer = baseDocument.layers.find((candidate) => candidate.id === ctx.activeLayerId);
    if (!layer || layer.locked) throw new Error("Selecione uma camada desbloqueada para adicionar objetos.");
    const type = ctx.byId("new-shape-type").value;
    const element = {
      id: `${type}-${ctx.nextId++}`,
      type,
      xMm: ctx.numberFrom(ctx.byId("new-x"), "Posição X"),
      yMm: ctx.numberFrom(ctx.byId("new-y"), "Posição Y"),
      widthMm: ctx.numberFrom(ctx.byId("new-shape-width"), "Largura", type === "line" ? 0 : Number.MIN_VALUE),
      heightMm: ctx.numberFrom(ctx.byId("new-shape-height"), "Altura", type === "line" ? 0 : Number.MIN_VALUE),
      rotationDeg: 0,
      skewXDeg: 0,
      skewYDeg: 0,
      layerId: ctx.activeLayerId
    };
    if (type === "line" && element.widthMm === 0 && element.heightMm === 0) {
      throw new RangeError("A linha precisa ter comprimento maior que zero.");
    }
    ctx.currentDocument = createDocument({ ...baseDocument, elements: [...baseDocument.elements, element] });
    ctx.selectedIds = [element.id];
    ctx.selectedId = element.id;
    ctx.syncInspector();
    ctx.renderPreview();
    ctx.commitHistory();
  }

  function exportSvg() {
    const svg = renderSvg(ctx.readDocument());
    ctx.downloadFile(svg, ctx.getProjectFilename("svg"), "image/svg+xml;charset=utf-8");
    ctx.showNotice("SVG exportado com medidas em milímetros.");
  }

  async function saveProject({ saveAs = false } = {}) {
    const saveHistory = ctx.history;
    const contents = serializeProject(ctx.readDocument());
    const suggestedName = ctx.getProjectFilename("cbj");
    const desktop = globalThis.commburnDesktop;
    const target = saveAs ? null : saveHistory.fileTarget;
    if (desktop?.saveProject) {
      const currentPath = target?.path ?? null;
      const savedPath = await desktop.saveProject({ contents, suggestedName, filePath: currentPath });
      if (!savedPath) return;
      saveHistory.markSaved({ path: savedPath });
    } else if (typeof globalThis.showSaveFilePicker === "function") {
      try {
        let handle = target?.handle;
        if (handle && !await hasWritePermission(handle)) handle = null;
        handle ??= await globalThis.showSaveFilePicker({
          suggestedName,
          types: [{ description: "CommBurn", accept: { "application/json": [".cbj"] } }]
        });
        if (!await hasWritePermission(handle)) {
          throw new Error("Permissão de escrita negada para o arquivo do projeto.");
        }
        const writable = await handle.createWritable();
        await writable.write(contents);
        await writable.close();
        saveHistory.markSaved({ handle });
      } catch (error) {
        if (error?.name === "AbortError") return;
        throw error;
      }
    } else {
      ctx.downloadFile(contents, suggestedName, "application/json;charset=utf-8");
      saveHistory.markSaved(saveHistory.fileTarget);
    }
    ctx.renderSaveState();
    ctx.showNotice("Projeto editável salvo com camadas e objetos.");
  }

  async function importSvgFile(file) {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".svg")) throw new Error("Escolha um arquivo com extensão .svg.");
    if (file.size > 10 * 1024 * 1024) throw new RangeError("O SVG deve ter no máximo 10 MB.");
    const layer = ctx.currentDocument.layers.find((candidate) => candidate.id === ctx.activeLayerId);
    if (!layer || layer.locked) throw new Error("Selecione uma camada desbloqueada para importar objetos.");
    if (!globalThis.svgson?.parseSync) throw new Error("O parser SVG local não foi carregado.");

    const source = await file.text();
    const sanitizedSource = validateSvgSource(source);
    const tree = globalThis.svgson.parseSync(sanitizedSource);
    ctx.byId("svg-import-file-name").textContent = file.name;
    const dialog = ctx.byId("svg-import-dialog");
    const mode = await new Promise((resolve) => {
      dialog.addEventListener("close", () => {
        resolve(dialog.returnValue === "import" ? ctx.byId("svg-import-mode").value : null);
      }, { once: true });
      dialog.showModal();
    });
    if (!mode) return;

    const importOptions = {
      layerId: ctx.activeLayerId,
      fallbackLayer: layer,
      idPrefix: nextImportIdPrefix(ctx.currentDocument.elements.map((element) => element.id), ctx.nextId)
    };
    if (mode === "editable") {
      importOptions.forceLayerId = ctx.activeLayerId;
    }
    importOptions.splitShapes = ctx.byId("svg-import-split").checked;
    const imported = fitImportedToTable(importSvgTree(tree, importOptions), ctx.currentDocument.widthMm, ctx.currentDocument.heightMm);
    // Raster images never share a layer with vectors, so SVG images get their own layer.
    const imageLayer = imported.elements.some((element) => element.type === "image") ? ctx.createLayerRecord() : null;
    const importedElements = imageLayer ? moveImagesToLayer(imported.elements, imageLayer.id) : imported.elements;
    const elements = [...ctx.currentDocument.elements, ...importedElements];
    ctx.currentDocument = createDocument({
      ...ctx.currentDocument,
      layers: [...ctx.currentDocument.layers, ...imported.layers.filter((candidate) => candidate.id !== ctx.activeLayerId), ...(imageLayer ? [imageLayer] : [])],
      elements
    });
    ctx.widthInput.value = ctx.currentDocument.widthMm;
    ctx.heightInput.value = ctx.currentDocument.heightMm;
    ctx.nextId += imported.elements.length;
    ctx.selectedIds = [imported.elements.at(-1).id];
    ctx.selectedId = ctx.selectedIds[0];
    ctx.syncInspector();
    ctx.renderPreview();
    ctx.commitHistory();
    const imageNotice = imageLayer ? ` ${ctx.i18n.t("ui.dialogs.svgImagesNewLayer")}` : "";
    const styleCount = imported.ignoredStyles.reduce((total, entry) => total + entry.count, 0);
    const importNotice = imported.scale < 1
      ? `SVG importado: ${imported.elements.length} objeto(s), reduzido a ${(imported.scale * 100).toFixed(1)}% para caber na mesa. A área de trabalho foi mantida.`
      : `SVG importado: ${imported.elements.length} objeto(s) editável(is), em milímetros.`;
    ctx.showNotice(`${styleCount
      ? `${importNotice} ${ctx.i18n.t("ui.import.styleIgnored", { count: styleCount })}`
      : importNotice}${imageNotice}${missingFontNotice()}`);
  }

  // Fonts are never embedded in project or SVG files, so loading one that uses a font this computer lacks is warned about.
  function missingFontNotice() {
    return missingFontNoticeText(ctx.currentDocument.elements, ctx.missingFontElementIds, ctx.i18n.t);
  }

  async function importProjectFile(file, { filePath = null } = {}) {
    if (file.size === 0 || file.size > MAX_PROJECT_BYTES) {
      throw new RangeError(`O projeto deve ter entre 1 byte e ${MAX_PROJECT_BYTES / (1024 * 1024)} MB.`);
    }
    const source = await file.text();
    // Older format versions are never corrected silently: known per-version
    // tolerances go through a correction dialog first, and cancelling
    // leaves the current document untouched.
    const { version, corrections } = inspectProjectSource(source);
    if (corrections.length > 0) {
      ctx.byId("project-correction-body").textContent = ctx.i18n.t("ui.dialogs.projectCorrectionBody", { version });
      ctx.byId("project-correction-list").textContent = corrections
        .map((correction) => ctx.i18n.t(correction.code, correction))
        .join(" ");
      const dialog = ctx.byId("project-correction-dialog");
      const accepted = await new Promise((resolve) => {
        dialog.addEventListener("close", () => resolve(dialog.returnValue === "apply"), { once: true });
        dialog.showModal();
      });
      if (!accepted) return;
    }
    const imported = parseProject(source);
    ctx.projectNameInput.value = file.name.replace(/(?:\.commburn)?\.(?:cbj|json)$/i, "") || ctx.i18n.t("app.unsavedProject");
    ctx.projectNameIsUserValue = true;
    ctx.currentDocument = imported;
    ctx.generatedLayerNames.clear();
    ctx.activeLayerId = imported.layers[0].id;
    ctx.selectedIds = [];
    ctx.selectedId = null;
    ctx.widthInput.value = imported.widthMm;
    ctx.heightInput.value = imported.heightMm;
    ctx.setOrigin(imported.origin);
    ctx.history.reset(imported);
    ctx.history.markSaved(filePath ? { path: filePath } : null);
    ctx.syncInspector();
    ctx.renderPreview();
    ctx.renderSaveState();
    // The project's installed fonts are read now, without waiting for a click in a font field,
    // then the stage and the notice are refreshed with the result.
    await readProjectSystemFonts(imported);
    ctx.renderPreview();
    ctx.showNotice(`Projeto CommBurn carregado e validado.${missingFontNotice()}`);
  }

  // Unreadable fonts are not an error here: the stage keeps its fallback and the planner reports them.
  async function readProjectSystemFonts(documentModel) {
    try {
      await prepareSystemOutlineFonts(documentModel.elements);
    } catch {
      // Permission denied or unsupported browser: the missing-font notice explains what is unavailable.
    }
    clearFontAvailability();
  }


  return { addText, addShape, exportSvg, saveProject, importSvgFile, importProjectFile };
}
