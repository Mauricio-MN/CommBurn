export const STAGE_BACKGROUND_DEFAULT = "#ffffff";
export const STAGE_BACKGROUND_STORAGE_KEY = "commburn.stageBackground";
export const STAGE_BACKGROUND_MODE_DEFAULT = "color";
export const STAGE_BACKGROUND_MODE_STORAGE_KEY = "commburn.stageBackgroundMode";

export function normalizeStageBackground(value) {
  return typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value)
    ? value.toLowerCase()
    : STAGE_BACKGROUND_DEFAULT;
}

export function normalizeStageBackgroundMode(value) {
  return value === "checkerboard" ? value : STAGE_BACKGROUND_MODE_DEFAULT;
}

export function applyStageBackground(artboard, color) {
  artboard.style.setProperty("--artboard-bg", normalizeStageBackground(color));
}

export function applyStageBackgroundMode(artboard, mode) {
  artboard.setAttribute("data-background-mode", normalizeStageBackgroundMode(mode));
}
