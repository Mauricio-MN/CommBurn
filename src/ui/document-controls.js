// Document, origin, stage-background and font controls: DOM wiring owned by this module.
// The elements and read/write helpers are returned to app.js, which keeps document state.
import { STAGE_BACKGROUND_DEFAULT, STAGE_BACKGROUND_MODE_DEFAULT, STAGE_BACKGROUND_MODE_STORAGE_KEY, STAGE_BACKGROUND_STORAGE_KEY, applyStageBackground, applyStageBackgroundMode, normalizeStageBackground, normalizeStageBackgroundMode } from "./stage-background.js";
import { cacheSystemFontFamilies, createFontPicker, listSystemFontFamilies, readCachedSystemFontFamilies } from "./font-options.js";

const COMMON_SYSTEM_FAMILIES = ["Arial", "Helvetica", "Times New Roman", "Georgia", "Verdana", "Courier New", "Segoe UI", "Roboto"];

export function createDocumentControls(ctx) {
  const widthInput = ctx.byId("width");
  const heightInput = ctx.byId("height");
  const originInput = ctx.byId("origin");
  const originButtons = [...document.querySelectorAll("[data-origin-corner]")];
  function setOriginCorner(corner) {
    originInput.value = corner;
    for (const button of originButtons) {
      button.setAttribute("aria-checked", String(button.dataset.originCorner === corner));
    }
  }
  for (const button of originButtons) {
    button.addEventListener("click", () => {
      setOriginCorner(button.dataset.originCorner);
      originInput.dispatchEvent(new Event("change"));
    });
  }
  const flipXInput = ctx.byId("flip-x");
  const flipYInput = ctx.byId("flip-y");
  function readOrigin() {
    return { corner: originInput.value, flipX: flipXInput.checked, flipY: flipYInput.checked };
  }
  function setOrigin(origin) {
    setOriginCorner(origin.corner);
    flipXInput.checked = Boolean(origin.flipX);
    flipYInput.checked = Boolean(origin.flipY);
  }
  const startAnchorInput = ctx.byId("start-anchor");
  const startAnchorButtons = [...document.querySelectorAll("[data-anchor-point]")];
  function setStartAnchor(point) {
    startAnchorInput.value = point;
    for (const button of startAnchorButtons) {
      button.setAttribute("aria-checked", String(button.dataset.anchorPoint === point));
    }
  }
  for (const button of startAnchorButtons) {
    button.addEventListener("click", () => {
      setStartAnchor(button.dataset.anchorPoint);
      startAnchorInput.dispatchEvent(new Event("change"));
    });
  }
  const textInput = ctx.byId("text-content");
  const fontFamilyInput = ctx.byId("font-family");
  const fontSizeInput = ctx.byId("font-size");
  const artboard = ctx.byId("artboard");
  const stageBackgroundInput = ctx.byId("stage-background");
  let storedStageBackground = STAGE_BACKGROUND_DEFAULT;
  try { storedStageBackground = localStorage.getItem(STAGE_BACKGROUND_STORAGE_KEY) ?? STAGE_BACKGROUND_DEFAULT; } catch {}
  stageBackgroundInput.value = normalizeStageBackground(storedStageBackground);
  applyStageBackground(artboard, stageBackgroundInput.value);
  const checkerboardButton = ctx.byId("checkerboard-toggle");
  let storedStageBackgroundMode = STAGE_BACKGROUND_MODE_DEFAULT;
  try { storedStageBackgroundMode = localStorage.getItem(STAGE_BACKGROUND_MODE_STORAGE_KEY) ?? STAGE_BACKGROUND_MODE_DEFAULT; } catch {}
  function setStageBackgroundMode(mode) {
    const normalizedMode = normalizeStageBackgroundMode(mode);
    applyStageBackgroundMode(artboard, normalizedMode);
    checkerboardButton.setAttribute("aria-pressed", String(normalizedMode === "checkerboard"));
    try { localStorage.setItem(STAGE_BACKGROUND_MODE_STORAGE_KEY, normalizedMode); } catch {}
  }
  setStageBackgroundMode(storedStageBackgroundMode);
  checkerboardButton.addEventListener("click", () => {
    setStageBackgroundMode(artboard.dataset.backgroundMode === "checkerboard" ? "color" : "checkerboard");
  });
  stageBackgroundInput.addEventListener("input", () => {
    const color = normalizeStageBackground(stageBackgroundInput.value);
    applyStageBackground(artboard, color);
    try { localStorage.setItem(STAGE_BACKGROUND_STORAGE_KEY, color); } catch {}
  });
  const fontListStatus = ctx.byId("font-list-status");
  let systemFontFamilies = [];
  try { systemFontFamilies = readCachedSystemFontFamilies(localStorage); } catch {}
  const fontPickers = [];

  // Named system families are listed for convenience; only sans-serif, serif and monospace become G-code outlines.
  function getFontChoices() {
    const builtIn = [
      { family: "sans-serif", label: ctx.i18n.t("ui.creation.sansSerif") },
      { family: "serif", label: ctx.i18n.t("ui.creation.serif") },
      { family: "monospace", label: ctx.i18n.t("ui.creation.monospace") }
    ];
    const known = new Set(builtIn.map(({ family }) => family.toLowerCase()));
    const systemChoice = (family) => ({ family, label: ctx.i18n.t("ui.creation.systemFontChoice", { family }) });
    const listed = [...COMMON_SYSTEM_FAMILIES, ...systemFontFamilies]
      .filter((family) => {
        const key = family.toLowerCase();
        if (known.has(key)) return false;
        known.add(key);
        return true;
      })
      .map(systemChoice);
    return [...builtIn, ...listed];
  }

  for (const input of [fontFamilyInput, ctx.byId("object-font")]) {
    fontPickers.push(createFontPicker(input, {
      getFonts: getFontChoices,
      fontFaceSet: document.fonts,
      emptyText: ctx.i18n.t("ui.creation.noFontMatches")
    }));
  }

  // Installed fonts need a user gesture and browser permission; the typed-name flow stays available either way.
  let systemFontsState = "idle";
  async function loadSystemFonts() {
    if (systemFontsState === "loading") return;
    systemFontsState = "loading";
    const { status, families } = await listSystemFontFamilies(window);
    if (status !== "loaded") {
      systemFontsState = "failed";
      fontListStatus.hidden = false;
      fontListStatus.textContent = ctx.i18n.t(status === "unsupported" ? "ui.creation.systemFontsUnsupported" : "ui.creation.systemFontsDenied");
      return;
    }
    systemFontsState = "loaded";
    systemFontFamilies = families;
    try { cacheSystemFontFamilies(localStorage, families); } catch {}
    for (const picker of fontPickers) picker.refresh();
    fontListStatus.hidden = true;
  }
  ctx.byId("load-system-fonts").addEventListener("click", () => { void loadSystemFonts(); });
  // The desktop app lists installed fonts on the first click in a font field (the gesture the browser
  // API requires), so it needs no button. Fonts are never embedded in project or SVG files.
  if (window.commburnDesktop) {
    ctx.byId("load-system-fonts").hidden = true;
    for (const input of [fontFamilyInput, ctx.byId("object-font")]) {
      input.addEventListener("pointerdown", () => {
        if (systemFontsState === "idle") void loadSystemFonts();
      });
    }
  }


  return { widthInput, heightInput, originInput, flipXInput, flipYInput, readOrigin, setOrigin, startAnchorInput, setStartAnchor, textInput, fontFamilyInput, fontSizeInput, artboard, getFontChoices };
}
