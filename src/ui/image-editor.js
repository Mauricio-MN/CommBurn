// Raster image import/edit flow built on the local Jodit image editor.
// Document state stays in app.js and is accessed through ctx; images are
// embedded as PNG data URIs sized in millimetres, stretched to their box.
import { createDocument } from "../core/document.js";
import { layerAcceptsKind } from "../core/image-layers.js";

export function createImageEditor(ctx) {
  const IMAGE_EDITOR_PT_BR = {
    id: "pt-BR",
    name: "Português (Brasil)",
    messages: {
      Save: "Salvar",
      "Save as": "Salvar como",
      "Failed to load the image": "Não foi possível carregar a imagem",
      Colour: "Cor",
      Font: "Fonte",
      "Add text": "Adicionar texto",
      Focus: "Foco",
      Radial: "Radial",
      Linear: "Linear",
      Intensity: "Intensidade",
      Radius: "Raio",
      "Zoom out": "Reduzir zoom",
      "Zoom in": "Aumentar zoom",
      Reset: "Redefinir",
      Undo: "Desfazer",
      Redo: "Refazer",
      Adjust: "Ajustar",
      Finetune: "Ajuste fino",
      Filters: "Filtros",
      Watermark: "Marca d'água",
      Annotate: "Anotar",
      Resize: "Redimensionar",
      Crop: "Recortar",
      Rotate: "Girar",
      "Flip X": "Inverter X",
      "Flip Y": "Inverter Y",
      Brightness: "Brilho",
      Contrast: "Contraste",
      Saturation: "Saturação",
      Blur: "Desfoque",
      Warmth: "Temperatura",
      Original: "Original",
      Invert: "Inverter cores",
      "Black & White": "Preto e branco",
      Sepia: "Sépia",
      Solarize: "Solarizar",
      Width: "Largura",
      Height: "Altura",
      px: "px",
      "Aspect ratio locked": "Proporção bloqueada",
      "Aspect ratio unlocked": "Proporção livre",
      "Reset size": "Redefinir tamanho",
      Size: "Tamanho",
      Left: "Esquerda",
      Center: "Centro",
      Right: "Direita",
      Delete: "Excluir",
      Text: "Texto",
      "Watermark text": "Texto da marca d'água",
      "Add watermark": "Adicionar marca d'água",
      "Reset all changes? You can still undo afterwards.": "Redefinir todas as alterações? Ainda será possível desfazer depois."
    }
  };

  function layerAcceptsImages(layer) {
    return layerAcceptsKind(ctx.currentDocument.elements, layer.id, "raster");
  }

  function askNewLayerForImage() {
    const dialog = ctx.byId("image-layer-dialog");
    return new Promise((resolve) => {
      dialog.addEventListener("close", () => resolve(dialog.returnValue === "new-layer"), { once: true });
      dialog.showModal();
    });
  }

  async function openImageEditor(file = null) {
    let target;
    let sourceBlob;
    let layerId;
    if (file) {
      if (file.size === 0 || file.size > 25 * 1024 * 1024) {
        throw new RangeError("A imagem deve ter entre 1 byte e 25 MB.");
      }
      const extension = file.name.toLowerCase().split(".").at(-1);
      const mimeByExtension = {
        png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", jfif: "image/jpeg", jpe: "image/jpeg",
        gif: "image/gif", webp: "image/webp", bmp: "image/bmp", avif: "image/avif",
        tif: "image/tiff", tiff: "image/tiff"
      };
      // JFIF é JPEG: alguns navegadores/SO reportam .jfif como image/pjpeg, vazio ou octet-stream.
      const isJpegAlias = extension === "jfif" || extension === "jpe" || file.type === "image/pjpeg";
      if (!isJpegAlias && ((file.type && !file.type.startsWith("image/")) || (!file.type && !mimeByExtension[extension]))) {
        throw new TypeError("Escolha um arquivo de imagem compatível com o navegador.");
      }
      let layer = ctx.currentDocument.layers.find((candidate) => candidate.id === ctx.activeLayerId);
      if (!layer || layer.locked) throw new Error("Selecione uma camada desbloqueada para importar objetos.");
      if (!layerAcceptsImages(layer)) {
        if (!await askNewLayerForImage()) throw new Error(ctx.i18n.t("ui.dialogs.imageLayerRejected"));
        ctx.addLayer();
        layer = ctx.currentDocument.layers.find((candidate) => candidate.id === ctx.activeLayerId);
      }
      layerId = layer.id;
      target = { mode: "import", layerId };
      sourceBlob = file.type && !isJpegAlias ? file : new Blob([file], { type: isJpegAlias ? "image/jpeg" : mimeByExtension[extension] });
    } else {
      const source = ctx.currentDocument.elements.find((element) => element.id === ctx.selectedId);
      if (!source || source.type !== "image") throw new Error("Selecione uma imagem raster para editar.");
      const layer = ctx.currentDocument.layers.find((candidate) => candidate.id === source.layerId);
      if (!layer || layer.locked) throw new Error("Desbloqueie a camada da imagem antes de editá-la.");
      target = { mode: "edit", elementId: source.id, layerId: source.layerId };
      sourceBlob = ctx.imageBlobFromDataUri(source.imageDataUri);
    }

    ctx.pendingImageEdit = target;
    ctx.byId("apply-image-edit").disabled = true;
    ctx.byId("image-editor-status").textContent = "Carregando imagem no editor…";
    ctx.byId("image-edit-dialog").showModal();
    try {
      ctx.rasterImageEditor = new ctx.RasterImageEditor({
        container: ctx.byId("image-editor-container"),
        locale: IMAGE_EDITOR_PT_BR.id,
        locales: [IMAGE_EDITOR_PT_BR],
        maxSourcePixels: 20_000_000,
        previewMaxSize: 1600
      });
      await ctx.rasterImageEditor.fromBlob(sourceBlob);
      const dimensions = ctx.rasterImageEditor.state.source;
      if (!dimensions || !dimensions.width || !dimensions.height) {
        throw new RangeError("O editor não encontrou dimensões válidas para a imagem.");
      }
      if (dimensions.width * dimensions.height > 20_000_000) {
        throw new RangeError("A imagem excede o limite de 20 milhões de pixels.");
      }

      const existing = target.mode === "edit"
        ? ctx.currentDocument.elements.find((element) => element.id === target.elementId)
        : null;
      if (existing) {
        ctx.byId("image-import-width").value = existing.widthMm;
        ctx.byId("image-import-height").value = existing.heightMm;
      } else {
        const mmPerPixel = 25.4 / 96;
        const fit = Math.min(1,
          ctx.currentDocument.widthMm / (dimensions.width * mmPerPixel),
          ctx.currentDocument.heightMm / (dimensions.height * mmPerPixel));
        ctx.byId("image-import-width").value = Math.max(0.1, Number((dimensions.width * mmPerPixel * fit).toFixed(2)));
        ctx.byId("image-import-height").value = Math.max(0.1, Number((dimensions.height * mmPerPixel * fit).toFixed(2)));
      }
      ctx.byId("image-editor-status").textContent =
        `${dimensions.width} × ${dimensions.height} px · ajuste o tamanho final do objeto em milímetros.`;
      ctx.byId("apply-image-edit").disabled = false;
    } catch (error) {
      ctx.byId("image-edit-dialog").close();
      throw error;
    }
  }

  async function applyImageEdit() {
    if (!ctx.rasterImageEditor || !ctx.pendingImageEdit) throw new Error("Abra uma imagem no editor antes de aplicar.");
    const widthInputMm = ctx.byId("image-import-width");
    const heightInputMm = ctx.byId("image-import-height");
    const widthMm = ctx.numberFrom(widthInputMm, "Largura", Number.MIN_VALUE);
    const heightMm = ctx.numberFrom(heightInputMm, "Altura", Number.MIN_VALUE);
    ctx.byId("apply-image-edit").disabled = true;
    try {
      const imageBlob = await ctx.rasterImageEditor.toBlob({ type: "image/png" });
      if (imageBlob.size > 25 * 1024 * 1024) {
        throw new RangeError("A imagem editada excede 25 MB; reduza suas dimensões no editor.");
      }
      const bitmap = await createImageBitmap(imageBlob);
      const pixelWidth = bitmap.width;
      const pixelHeight = bitmap.height;
      bitmap.close();
      if (!pixelWidth || !pixelHeight || pixelWidth * pixelHeight > 20_000_000) {
        throw new RangeError("A imagem editada precisa ter dimensões válidas e no máximo 20 milhões de pixels.");
      }
      const imageDataUri = await ctx.blobToDataUri(imageBlob);
      const layer = ctx.currentDocument.layers.find((candidate) => candidate.id === ctx.pendingImageEdit.layerId);
      if (!layer || layer.locked) throw new Error("Desbloqueie a camada de destino antes de aplicar a imagem.");
      if (ctx.pendingImageEdit.mode === "edit") {
        const source = ctx.currentDocument.elements.find((element) => element.id === ctx.pendingImageEdit.elementId);
        if (!source || source.type !== "image") throw new Error("A imagem selecionada não está mais no documento.");
        ctx.currentDocument = createDocument({
          ...ctx.readDocument(),
          elements: ctx.currentDocument.elements.map((element) => element.id === source.id
            ? { ...element, imageDataUri, widthMm, heightMm }
            : element)
        });
        ctx.selectedIds = [source.id];
        ctx.selectedId = source.id;
      } else {
        const element = {
          id: `image-${ctx.nextId++}`,
          type: "image",
          xMm: 0,
          yMm: 0,
          widthMm,
          heightMm,
          imageDataUri,
          preserveAspectRatio: "none",
          rotationDeg: 0,
          skewXDeg: 0,
          skewYDeg: 0,
          layerId: layer.id
        };
        ctx.currentDocument = createDocument({ ...ctx.readDocument(), elements: [...ctx.currentDocument.elements, element] });
        ctx.selectedIds = [element.id];
        ctx.selectedId = element.id;
      }
      const editMode = ctx.pendingImageEdit.mode;
      ctx.activeLayerId = layer.id;
      ctx.syncInspector();
      ctx.renderPreview();
      ctx.commitHistory();
      ctx.byId("image-edit-dialog").close();
      ctx.showNotice(editMode === "edit"
        ? "Imagem editada e atualizada no documento."
        : "Imagem editada, incorporada e dimensionada em milímetros.");
    } finally {
      if (ctx.rasterImageEditor) ctx.byId("apply-image-edit").disabled = false;
    }
  }

  return { layerAcceptsImages, openImageEditor, applyImageEdit };
}
