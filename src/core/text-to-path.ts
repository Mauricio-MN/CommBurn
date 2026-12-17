import { CommBurnRangeError } from "./i18n.js";
import * as opentype from "../../node_modules/opentype.js/dist/opentype.mjs";

// Only these bundled OpenType families are built in. Other names become outlines only after their
// font file is registered with registerSystemOutlineFont.
const FAMILY_FILE_BASE: Readonly<Record<string, string>> = Object.freeze({
  "sans-serif": "DejaVuSans",
  serif: "DejaVuSerif",
  monospace: "DejaVuSansMono",
  "CommBurn Sans": "DejaVuSans",
  "CommBurn Serif": "DejaVuSerif",
  "CommBurn Mono": "DejaVuSansMono"
});
const STYLE_FILE_SUFFIX: Readonly<Record<string, string>> = Object.freeze({
  "normal|normal": "",
  "bold|normal": "-Bold",
  "normal|italic": "-Oblique",
  "bold|italic": "-BoldOblique"
});
const OUTLINE_FILES = [...new Set(Object.values(FAMILY_FILE_BASE))]
  .flatMap((base) => Object.values(STYLE_FILE_SUFFIX).map((suffix) => `${base}${suffix}.woff`));
const MAX_TEXT_CHARACTERS = 5000;
const MAX_TEXT_SEGMENTS = 100000;

// The slice of the untyped opentype.js API used here. Coordinates and sizes
// passed to getPath are in millimetres; advanceWidth and unitsPerEm are in
// font units.
type OutlinePathCommand = {
  type: string;
  [key: string]: unknown;
};

type OutlineGlyph = {
  index: number;
  advanceWidth: number;
  // opentype.js signature: getPath(x, y, fontSize, options, font). The font
  // goes last; passing it as options silently drops it.
  getPath(
    xMm: number,
    baselineYMm: number,
    fontSizeMm: number,
    options: { kerning?: boolean } | undefined,
    font: OutlineFont
  ): { commands: OutlinePathCommand[] };
};

type OutlineFont = {
  unitsPerEm: number;
  charToGlyph(character: string): OutlineGlyph;
  // Kerning between two glyphs, in font units (negative tightens the pair).
  getKerningValue(leftGlyph: OutlineGlyph, rightGlyph: OutlineGlyph): number;
};

type OutlinePath = {
  commands: OutlinePathCommand[];
  closePath(): void;
  toPathData(decimalPlaces: number): string;
  getBoundingBox(): { x1: number; y1: number; x2: number; y2: number };
};

// The text element fields the outline conversion reads: xMm/yMm is the pen
// origin of the first line in millimetres (yMm is its baseline) and
// fontSizeMm is the em size in millimetres.
export type TextOutlineElement = {
  xMm: number;
  yMm: number;
  text: string;
  fontSizeMm: number;
  fontFamily?: string;
  fontWeight?: string;
  fontStyle?: string;
  // Horizontal stretch about xMm; omitted or 1 keeps the font's proportions.
  stretchX?: number;
};

const loadedFiles = new Map<string, OutlineFont>(await Promise.all(OUTLINE_FILES.map(async (file): Promise<[string, OutlineFont]> => {
  const url = new URL(`./fonts/${file}`, import.meta.url);
  let bytes: ArrayBuffer;
  if (import.meta.url.startsWith("file:")) {
    const { readFile } = await import("node:fs/promises");
    const buffer = await readFile(url);
    bytes = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
  } else {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Unable to load bundled font: ${file}`);
    bytes = await response.arrayBuffer();
  }
  return [file, opentype.parse(bytes) as OutlineFont];
})));

// Font files the caller read itself (Local Font Access in the browser, or a job payload on the server).
const systemFonts = new Map<string, OutlineFont>();

export function outlineFamilyName(fontFamily: string): string {
  // A single name only: a font list such as "Arial, sans-serif" would silently
  // outline with a different face than the one shown on screen.
  return String(fontFamily).trim().replace(/^(["'])(.*)\1$/, "$2");
}

function systemFontKey(fontFamily: string, fontWeight: string, fontStyle: string): string {
  return `${outlineFamilyName(fontFamily)}|${fontWeight}|${fontStyle}`;
}

export function hasOutlineFont(fontFamily: string): boolean {
  return Object.hasOwn(FAMILY_FILE_BASE, outlineFamilyName(fontFamily));
}

export function hasSystemOutlineFont(fontFamily: string, fontWeight = "normal", fontStyle = "normal"): boolean {
  return systemFonts.has(systemFontKey(fontFamily, fontWeight, fontStyle));
}

// Bundled names are never replaced by a registered file.
export function registerSystemOutlineFont(fontFamily: string, fontWeight: string, fontStyle: string, bytes: ArrayBuffer): void {
  if (hasOutlineFont(fontFamily)) return;
  let font: OutlineFont;
  try {
    font = opentype.parse(bytes) as OutlineFont;
  } catch {
    throw new CommBurnRangeError("grbl.unreadableTextFont", { fontFamily });
  }
  systemFonts.set(systemFontKey(fontFamily, fontWeight, fontStyle), font);
}

export type SystemOutlineFontPayload = { fontFamily: string; fontWeight: string; fontStyle: string; dataBase64: string };

export function registerSystemOutlineFontPayload(entries: readonly SystemOutlineFontPayload[]): void {
  if (!Array.isArray(entries)) throw new TypeError("System font payload must be an array");
  for (const { fontFamily, fontWeight, fontStyle, dataBase64 } of entries) {
    let bytes: ArrayBuffer;
    try {
      const binary = atob(dataBase64);
      const view = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index += 1) view[index] = binary.charCodeAt(index);
      bytes = view.buffer;
    } catch {
      throw new CommBurnRangeError("grbl.unreadableTextFont", { fontFamily });
    }
    registerSystemOutlineFont(fontFamily, fontWeight, fontStyle, bytes);
  }
}

function resolveOutlineFont(fontFamily = "sans-serif", fontWeight = "normal", fontStyle = "normal"): OutlineFont | null | undefined {
  if (!hasOutlineFont(fontFamily)) return systemFonts.get(systemFontKey(fontFamily, fontWeight, fontStyle)) ?? null;
  const name = outlineFamilyName(fontFamily);
  const suffix = STYLE_FILE_SUFFIX[`${fontWeight}|${fontStyle}`];
  return suffix === undefined ? null : loadedFiles.get(`${FAMILY_FILE_BASE[name]}${suffix}.woff`);
}

function unsupportedGlyph(character: string): CommBurnRangeError {
  return new CommBurnRangeError(
    "grbl.unsupportedTextGlyph",
    { character },
    { message: `GRBL text contains an unsupported character: ${character}` }
  );
}

export function createTextOutlinePath(element: TextOutlineElement): OutlinePath {
  const font = resolveOutlineFont(element.fontFamily ?? "sans-serif", element.fontWeight ?? "normal", element.fontStyle ?? "normal");
  if (!font) throw new CommBurnRangeError("grbl.unsupportedTextFont", { fontFamily: element.fontFamily });
  if (typeof element.text !== "string") throw new TypeError("Text element must contain a string");
  if (element.text.length > MAX_TEXT_CHARACTERS) {
    throw new CommBurnRangeError("grbl.textTooLong", { limit: MAX_TEXT_CHARACTERS });
  }

  const path = new opentype.Path() as OutlinePath;
  const scale = element.fontSizeMm / font.unitsPerEm;
  const spaceAdvance = font.charToGlyph(" ").advanceWidth * scale;
  let segmentCount = 0;
  const lines = element.text.normalize("NFC").replace(/\r\n?/g, "\n").split("\n");

  for (const [lineIndex, line] of lines.entries()) {
    let penX = element.xMm;
    let previousGlyph: OutlineGlyph | null = null;
    const baseline = element.yMm + lineIndex * element.fontSizeMm * 1.2;
    for (const character of line) {
      if (character === "\t") {
        penX += spaceAdvance * 4;
        previousGlyph = null;
        continue;
      }
      const glyph = font.charToGlyph(character);
      if (glyph.index === 0 && character !== "\u0000") throw unsupportedGlyph(character);
      // Kerning lives in the pen advance between glyphs, not in a glyph's own
      // outline: without this, pairs like "VA" in the serif face sit at their
      // unkerned spacing. Faces without kerning pairs return 0 and are unchanged.
      if (previousGlyph) penX += font.getKerningValue(previousGlyph, glyph) * scale;
      const glyphPath = glyph.getPath(penX, baseline, element.fontSizeMm, undefined, font);
      let contourOpen = false;
      for (const command of glyphPath.commands) {
        if (command.type === "M" && contourOpen) path.closePath();
        path.commands.push(command);
        contourOpen = command.type === "M" || (contourOpen && command.type !== "Z");
      }
      if (contourOpen) path.closePath();
      segmentCount += glyphPath.commands.length;
      if (segmentCount > MAX_TEXT_SEGMENTS) {
        throw new CommBurnRangeError("grbl.textTooComplex", { limit: MAX_TEXT_SEGMENTS });
      }
      penX += glyph.advanceWidth * scale;
      previousGlyph = glyph;
    }
  }

  const stretchX = element.stretchX ?? 1;
  if (stretchX !== 1) {
    // Stretching the finished outline keeps glyphs, advances, and kerning in the same proportions.
    for (const command of path.commands) {
      for (const key of ["x", "x1", "x2"]) {
        const value = command[key];
        if (typeof value === "number") command[key] = element.xMm + (value - element.xMm) * stretchX;
      }
    }
  }

  return path;
}

export function createTextOutlinePathData(element: TextOutlineElement): string {
  const path = createTextOutlinePath(element);
  return path.commands.length ? path.toPathData(6) : "";
}

// Extent of the glyph outlines in millimetres: the geometry the laser cuts and the stage draws.
export function getTextOutlineBounds(element: TextOutlineElement): { left: number; top: number; right: number; bottom: number } | null {
  const path = createTextOutlinePath(element);
  if (!path.commands.length) return null;
  const box = path.getBoundingBox();
  return { left: box.x1, top: box.y1, right: box.x2, bottom: box.y2 };
}
