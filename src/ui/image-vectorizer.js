// Raster-to-vector conversion dialog: trace preview in a worker, colour
// selection and applying the resulting paths. Document state stays in app.js.
import { createDocument, renderSvg } from "../core/document.js";
import { importTracedImageSvg } from "../core/image-trace.js";
import { validateSvgSource } from "../core/svg-import.js";
import { vectorTargetLayers } from "../core/image-layers.js";

export function createImageVectorizer(ctx) {
  function imageConversionOptions(element) {
    const readNumber = (id, label) => {
      return ctx.numberFrom(ctx.byId(id), label);
    };
    return {
      xMm: element.xMm,
      yMm: element.yMm,
      widthMm: element.widthMm,
      heightMm: element.heightMm,
      idPrefix: `vector-${crypto.randomUUID()}`,
      traceOptions: {
        numberofcolors: readNumber("image-vector-colors", "Quantidade de cores"),
        pathomit: readNumber("image-vector-pathomit", "Remoção de detalhes"),
        ltres: readNumber("image-vector-line-tolerance", "Suavização de linhas"),
        qtres: readNumber("image-vector-curve-tolerance", "Ajuste de curvas"),
        colorsampling: 2,
        colorquantcycles: 3,
        layering: 0,
        rightangleenhance: true,
        scale: 1,
        roundcoords: 1,
        viewbox: true
      }
    };
  }

  function imageVectorStyleOptions() {
    const strokeColorMode = ctx.byId("image-vector-border-mode").value;
    const strokeInput = ctx.byId("image-vector-border-width");
    const strokeWidthMm = strokeColorMode === "none" ? 0 : ctx.numberFrom(strokeInput, "Espessura da borda");
    return { fillColorMode: "layer", strokeColorMode, strokeWidthMm };
  }

  function syncImageVectorStyleControls() {
    ctx.byId("image-vector-border-width").disabled = ctx.byId("image-vector-border-mode").value === "none";
  }

  function cancelImageTracePreview() {
    ctx.imageTraceCancellation?.();
  }

  function traceImageData(imageData, width, height, options) {
    return new Promise((resolve, reject) => {
      const worker = new Worker(new URL("./image-trace-worker.js", import.meta.url));
      let settled = false;
      const finish = (error, svg) => {
        if (settled) return;
        settled = true;
        worker.terminate();
        if (ctx.imageTraceCancellation === cancel) ctx.imageTraceCancellation = null;
        if (error) reject(error);
        else resolve(svg);
      };
      const cancel = () => finish(new Error("A prévia de vetorização foi cancelada."));
      ctx.imageTraceCancellation = cancel;
      worker.addEventListener("message", ({ data }) => {
        if (data.error) finish(new Error(data.error));
        else if (typeof data.svg !== "string") finish(new Error("O vetorizador não retornou um SVG."));
        else finish(null, data.svg);
      }, { once: true });
      worker.addEventListener("error", (event) => {
        event.preventDefault();
        finish(new Error(event.message || "Falha ao executar o vetorizador local."));
      }, { once: true });
      try {
        const pixels = imageData.data.slice();
        worker.postMessage({ pixels: pixels.buffer, width, height, options }, [pixels.buffer]);
      } catch (error) {
        finish(error);
      }
    });
  }

  async function vectorizeImageElement(element) {
    let drawable;
    let drawableWidth;
    let drawableHeight;
    let releaseDrawable = () => {};
    if (element.type === "image") {
      const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(element.imageDataUri);
      if (!match) throw new TypeError("A imagem incorporada tem um formato inválido.");
      const binary = atob(match[2]);
      const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
      drawable = await createImageBitmap(new Blob([bytes], { type: `image/${match[1]}` }));
      drawableWidth = drawable.width;
      drawableHeight = drawable.height;
      releaseDrawable = () => drawable.close();
    } else {
      throw new TypeError("Selecione uma imagem raster para converter em vetores.");
    }
    if (drawableWidth * drawableHeight > 20_000_000) {
      releaseDrawable();
      throw new RangeError("O objeto visual excede o limite de 20 milhões de pixels para conversão.");
    }
    const options = imageConversionOptions(element);
    const maximumSamples = 2_000_000;
    const sampleScale = Math.min(1, Math.sqrt(maximumSamples / (drawableWidth * drawableHeight)));
    const pixelWidth = Math.max(1, Math.min(drawableWidth, maximumSamples, Math.floor(drawableWidth * sampleScale)));
    const pixelHeight = Math.max(1, Math.min(
      drawableHeight,
      Math.floor(drawableHeight * sampleScale),
      Math.floor(maximumSamples / pixelWidth)
    ));
    const canvas = document.createElement("canvas");
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) {
      releaseDrawable();
      throw new Error("O navegador não disponibilizou o canvas necessário para processar a imagem.");
    }
    try {
      context.imageSmoothingQuality = "high";
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, pixelWidth, pixelHeight);
      context.drawImage(drawable, 0, 0, pixelWidth, pixelHeight);
    } finally {
      releaseDrawable();
    }
    const pixels = context.getImageData(0, 0, pixelWidth, pixelHeight);
    const traceSvg = await traceImageData(pixels, pixelWidth, pixelHeight, options.traceOptions);
    if (!globalThis.svgson?.parseSync) {
      throw new Error("O parser SVG local não foi carregado para converter as regiões.");
    }
    const tree = globalThis.svgson.parseSync(validateSvgSource(traceSvg));
    const sourceLayer = ctx.currentDocument.layers.find((layer) => layer.id === element.layerId);
    const imported = importTracedImageSvg(tree, {
      xMm: options.xMm,
      yMm: options.yMm,
      widthMm: element.widthMm,
      heightMm: element.heightMm,
      sourceLayer,
      idPrefix: `vector-${crypto.randomUUID()}`
    });
    return {
      elements: imported.elements,
      preview: { width: pixelWidth, height: pixelHeight },
      stats: { ...imported.stats, pixelWidth, pixelHeight }
    };
  }

  async function drawTracePreview(preview) {
    const canvas = ctx.byId("image-vector-preview");
    canvas.width = preview.width;
    canvas.height = preview.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("O navegador não disponibilizou o canvas de prévia.");
    const previewUrl = URL.createObjectURL(new Blob([preview.svg], { type: "image/svg+xml" }));
    try {
      const image = new Image();
      image.src = previewUrl;
      await image.decode();
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, preview.width, preview.height);
      context.drawImage(image, 0, 0, preview.width, preview.height);
    } finally {
      URL.revokeObjectURL(previewUrl);
    }
  }

  async function drawVectorPreview(
    result,
    source,
    selectedColors = new Set(result.elements.map((element) => element.color)),
    styles = { fillColorMode: "image", strokeColorMode: "none", strokeWidthMm: 0 }
  ) {
    const sourceLayer = ctx.currentDocument.layers.find((layer) => layer.id === source.layerId);
    const previewDocument = createDocument({
      widthMm: source.widthMm,
      heightMm: source.heightMm,
      layers: [sourceLayer],
      elements: result.elements.filter((element) => selectedColors.has(element.color)).map((element) => ({
        ...element,
        ...styles,
        xMm: element.xMm - source.xMm,
        yMm: element.yMm - source.yMm
      }))
    });
    const parsedSvg = new DOMParser().parseFromString(renderSvg(previewDocument), "image/svg+xml");
    if (parsedSvg.querySelector("parsererror")) throw new Error("Não foi possível renderizar os vetores da prévia.");
    const svg = parsedSvg.documentElement;
    svg.setAttribute("width", `${result.preview.width}px`);
    svg.setAttribute("height", `${result.preview.height}px`);
    svg.setAttribute("viewBox", `0 0 ${source.widthMm} ${source.heightMm}`);
    svg.setAttribute("preserveAspectRatio", "none");
    await drawTracePreview({
      svg: new XMLSerializer().serializeToString(svg),
      width: result.preview.width,
      height: result.preview.height
    });
  }

  function updateImageVectorStyleControls() {
    try {
      syncImageVectorStyleControls();
      if (ctx.imageVectorResult) updateImageVectorStats(ctx.imageVectorResult);
      imageVectorStyleOptions();
    } catch (error) {
      ctx.byId("image-vector-stats").textContent = error instanceof ctx.FieldValidationError
        ? ""
        : ctx.i18n.t("ui.dialogs.vectorInvalidConfiguration", { error: ctx.formatError(error) });
      ctx.byId("apply-image-vector").disabled = true;
    }
  }

  function updateImageVectorStats(result) {
    const selectedElements = result.elements.filter((element) => ctx.imageVectorColors.has(element.color));
    const selectedColors = new Set(selectedElements.map((element) => element.color));
    ctx.byId("image-vector-stats").textContent = ctx.i18n.t("ui.dialogs.vectorStats", {
      regions: selectedElements.length,
      colors: selectedColors.size,
      width: result.stats.pixelWidth,
      height: result.stats.pixelHeight
    });
    ctx.byId("apply-image-vector").disabled = selectedElements.length === 0;
  }

  function showImageVectorColors(result, source) {
    const colorCounts = new Map();
    for (const element of result.elements) colorCounts.set(element.color, (colorCounts.get(element.color) ?? 0) + 1);
    ctx.imageVectorColors = new Set(colorCounts.keys());
    const options = ctx.byId("image-vector-color-options");
    options.replaceChildren(...Array.from(colorCounts, ([color, count]) => {
      const label = document.createElement("label");
      label.className = "image-vector-color-option";
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = true;
      checkbox.setAttribute("aria-label", ctx.i18n.t("ui.dialogs.vectorColorOption", { color, count }));
      const swatch = document.createElement("span");
      swatch.className = "image-vector-color-swatch";
      swatch.style.setProperty("--swatch-color", color);
      const caption = document.createElement("span");
      caption.textContent = `${color} · ${count}`;
      checkbox.addEventListener("change", () => {
        if (checkbox.checked) ctx.imageVectorColors.add(color);
        else ctx.imageVectorColors.delete(color);
        updateImageVectorStats(result);
        void drawVectorPreview(result, source, ctx.imageVectorColors).catch((error) => {
          ctx.byId("image-vector-stats").textContent = ctx.i18n.t("ui.dialogs.vectorPreviewUnavailable", { error: ctx.formatError(error) });
          ctx.byId("apply-image-vector").disabled = true;
        });
      });
      label.append(checkbox, swatch, caption);
      return label;
    }));
    updateImageVectorStats(result);
  }

  async function updateImageVectorPreview() {
    const sequence = ++ctx.imageVectorPreviewSequence;
    cancelImageTracePreview();
    ctx.imageVectorResult = null;
    ctx.byId("apply-image-vector").disabled = true;
    ctx.byId("image-vector-color-options").replaceChildren();
    ctx.byId("image-vector-stats").textContent = ctx.i18n.t("ui.dialogs.preparingVectorPreview");
    const source = ctx.currentDocument.elements.find((element) => element.id === ctx.imageVectorSourceId);
    if (!source || source.type !== "image") return;
    try {
      const result = await vectorizeImageElement(source);
      if (sequence !== ctx.imageVectorPreviewSequence) return;
      ctx.imageVectorResult = result;
      showImageVectorColors(result, source);
      await drawVectorPreview(result, source, ctx.imageVectorColors);
      if (sequence !== ctx.imageVectorPreviewSequence) return;
    } catch (error) {
      if (sequence !== ctx.imageVectorPreviewSequence) return;
      ctx.byId("image-vector-stats").textContent = error instanceof ctx.FieldValidationError
        ? ""
        : ctx.i18n.t("ui.dialogs.vectorConversionUnavailable", { error: ctx.formatError(error) });
    }
  }

  function syncImageVectorTargetOptions(sourceId) {
    const select = ctx.byId("image-vector-target");
    select.replaceChildren(new Option(ctx.i18n.t("ui.dialogs.newLayer"), "new"),
      ...vectorTargetLayers(ctx.currentDocument.layers, ctx.currentDocument.elements, sourceId).map((layer) => new Option(layer.name, layer.id)));
    select.value = "new";
  }

  function openImageVectorizer() {
    try {
      const source = ctx.currentDocument.elements.find((element) => element.id === ctx.selectedId);
      if (!source || source.type !== "image") {
        throw new Error("Selecione uma imagem raster para converter em vetores.");
      }
      const layer = ctx.currentDocument.layers.find((candidate) => candidate.id === source.layerId);
      if (!layer || layer.locked) throw new Error("Desbloqueie a camada da imagem antes de convertê-la.");
      if ((source.rotationDeg !== 0 || source.skewXDeg !== 0 || source.skewYDeg !== 0)
        && !window.confirm(ctx.i18n.t("ui.dialogs.vectorizeResetTransform"))) return;
      ctx.imageVectorSourceId = source.id;
      syncImageVectorTargetOptions(source.id);
      syncImageVectorStyleControls();
      ctx.byId("image-vector-dialog").showModal();
      void updateImageVectorPreview();
    } catch (error) {
      ctx.showNotice(error);
    }
  }

  function applyImageVectorization() {
    try {
      const source = ctx.currentDocument.elements.find((element) => element.id === ctx.imageVectorSourceId);
      if (!source || source.type !== "image" || !ctx.imageVectorResult) {
        throw new Error("Gere uma prévia vetorial válida para uma imagem raster antes de aplicar.");
      }
      const targetValue = ctx.byId("image-vector-target").value;
      const newLayer = targetValue === "new" ? ctx.createLayerRecord() : null;
      const targetLayerId = newLayer?.id ?? targetValue;
      if (!newLayer && !vectorTargetLayers(ctx.currentDocument.layers, ctx.currentDocument.elements, source.id).some((layer) => layer.id === targetLayerId)) {
        throw new Error(ctx.i18n.t("ui.dialogs.targetLayerUnavailable"));
      }
      const styles = imageVectorStyleOptions();
      const convertedElements = ctx.imageVectorResult.elements
        .filter((element) => ctx.imageVectorColors.has(element.color))
        .map((element) => ({ ...element, ...styles, layerId: targetLayerId }));
      if (!convertedElements.length) throw new Error("Selecione ao menos uma cor para converter.");
      const convertedIds = convertedElements.map((element) => element.id);
      const snapshot = ctx.readDocument();
      ctx.currentDocument = createDocument({
        ...snapshot,
        layers: newLayer ? [...ctx.currentDocument.layers, newLayer] : ctx.currentDocument.layers,
        elements: [
          ...ctx.currentDocument.elements.filter((element) => element.id !== source.id),
          ...convertedElements
        ]
      });
      ctx.selectedIds = convertedIds.length ? [convertedIds.at(-1)] : [];
      ctx.selectedId = convertedIds.at(-1) ?? null;
      ctx.activeLayerId = targetLayerId;
      ctx.syncInspector();
      ctx.renderPreview();
      ctx.commitHistory();
      ctx.byId("image-vector-dialog").close();
      ctx.showNotice(`${convertedIds.length} região(ões) vetorial(is) sólida(s) criada(s) em ${new Set(convertedElements.map((element) => element.color)).size} cor(es).`);
    } catch (error) {
      ctx.showNotice(error);
    }
  }


  return { imageConversionOptions, imageVectorStyleOptions, syncImageVectorStyleControls, cancelImageTracePreview, updateImageVectorStyleControls, updateImageVectorPreview, openImageVectorizer, applyImageVectorization };
}
