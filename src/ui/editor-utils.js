// Small formatting, validation and file helpers shared by the editor composition in app.js.
// State and callbacks owned by app.js arrive through ctx; nothing here owns document state.
import { clearNumberFieldError, showNumberFieldError, validateNumberField } from "./field-validation.js";
import { workspaceIntervals } from "./grid-intervals.js";

export function createEditorUtils(ctx) {
  // Blank input falls back to the generic sans-serif family, matching the default in new projects.
  function normalizeFontFamily(value) {
    return String(value ?? "").trim() || "sans-serif";
  }

  class FieldValidationError extends RangeError {
    constructor(input, result, label) {
      super(`${label} is invalid.`);
      this.code = `ui.validation.${result.code}`;
      this.input = input;
      this.result = result;
    }
  }

  function numberFrom(input, label, min = -Infinity) {
    const result = validateNumberField(input, { minimum: min });
    if (!result.valid) {
      showNumberFieldError(input, result, ctx.i18n.t, label);
      input.focus({ preventScroll: true });
      throw new FieldValidationError(input, result, label);
    }
    clearNumberFieldError(input);
    return result.value;
  }

  function formatRulerValue(valueMm, intervalMm) {
    const decimals = Math.max(0, Math.min(6, -Math.floor(Math.log10(intervalMm))));
    return Number(valueMm.toFixed(decimals));
  }

  // Labels read machine coordinates: when machine zero sits on the far edge, the ruler counts back from it.
  function renderRuler(container, lengthMm, pixelsPerMm, matrix, vertical = false, zeroAtEnd = false) {
    container.replaceChildren();
    const { gridStepMm: minorIntervalMm, majorIntervalMm } = workspaceIntervals(pixelsPerMm);
    container.dataset.majorIntervalMm = String(majorIntervalMm);
    container.dataset.minorIntervalMm = String(minorIntervalMm);
    const lastTick = Math.floor(lengthMm / minorIntervalMm + 1e-8);
    const ticksPerMajor = Math.round(majorIntervalMm / minorIntervalMm);
    const lastMajorTickIndex = Math.floor(lengthMm / majorIntervalMm + 1e-8) * ticksPerMajor;
    const containerRect = container.getBoundingClientRect();
    const screenPosition = (positionMm) => vertical
      ? matrix.d * positionMm + matrix.f - containerRect.top
      : matrix.a * positionMm + matrix.e - containerRect.left;
    for (let index = 0; index <= lastTick; index += 1) {
      const positionMm = index * minorIntervalMm;
      const isMajor = index % ticksPerMajor === 0;
      const atEnd = Math.abs(positionMm - lengthMm) < 1e-6;
      const mark = document.createElement("span");
      mark.className = `ruler-mark${isMajor ? " is-major" : " is-minor"}${index === 0 ? " is-start" : ""}${atEnd ? " is-end" : ""}`;
      if (isMajor) {
        // The label carries the centering transform so the tick line stays exactly on its position.
        const coordinateMm = zeroAtEnd ? lengthMm - positionMm : positionMm;
        const label = document.createElement("span");
        label.className = "ruler-label";
        label.textContent = String(formatRulerValue(coordinateMm, majorIntervalMm))
          + (index === lastMajorTickIndex ? " mm" : "");
        mark.append(label);
      }
      mark.style[vertical ? "top" : "left"] = `${screenPosition(positionMm)}px`;
      container.append(mark);
    }
    if (Math.abs(lastTick * minorIntervalMm - lengthMm) >= 1e-6) {
      const endMark = document.createElement("span");
      endMark.className = "ruler-mark is-minor is-end";
      endMark.style[vertical ? "top" : "left"] = `${screenPosition(lengthMm)}px`;
      container.append(endMark);
    }
  }


  function formatError(error) {
    if (error?.message === "Request body is too large") return ctx.i18n.t("ui.machine.requestTooLarge");
    return error?.code ? ctx.i18n.formatError(error) : error?.message ?? String(error);
  }

  function getProjectFilename(extension) {
    const baseName = ctx.projectNameInput.value.trim()
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-")
      .replace(/[. ]+$/g, "");
    return `${baseName || "Trabalho sem título"}.${extension}`;
  }

  function downloadFile(contents, filename, type) {
    // Native WebViews cannot download blobs; the Android shell hands the file to the share sheet instead.
    if (globalThis.commburnNativeShare) {
      globalThis.commburnNativeShare(contents, filename).catch((error) => ctx.showNotice(error));
      return;
    }
    const url = URL.createObjectURL(new Blob([contents], { type }));
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function imageBlobFromDataUri(dataUri) {
    const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUri);
    if (!match) throw new TypeError("A imagem incorporada tem um formato inválido.");
    const binary = atob(match[2]);
    return new Blob([Uint8Array.from(binary, (character) => character.charCodeAt(0))], { type: `image/${match[1]}` });
  }

  function blobToDataUri(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.addEventListener("load", () => {
        if (typeof reader.result !== "string") reject(new Error("Não foi possível codificar a imagem editada."));
        else resolve(reader.result);
      }, { once: true });
      reader.addEventListener("error", () => reject(reader.error ?? new Error("Não foi possível codificar a imagem editada.")), { once: true });
      reader.readAsDataURL(blob);
    });
  }

  // Natural pixel size of an embedded raster or SVG image, read from its data URI.
  async function loadNaturalRatio(uri) {
    const image = new Image();
    image.src = uri;
    await image.decode();
    return image.naturalWidth > 0 && image.naturalHeight > 0 ? image.naturalWidth / image.naturalHeight : null;
  }

  return { normalizeFontFamily, FieldValidationError, numberFrom, formatRulerValue, renderRuler, formatError, getProjectFilename, downloadFile, imageBlobFromDataUri, blobToDataUri, loadNaturalRatio };
}
