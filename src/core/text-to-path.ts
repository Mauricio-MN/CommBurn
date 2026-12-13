import { CommBurnRangeError } from "./i18n.js";
import * as opentype from "../../node_modules/opentype.js/dist/opentype.mjs";

// Only these bundled OpenType families produce laser outlines. Other font names (system fonts) are
// stored and drawn by name, but cannot be converted into G-code geometry.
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

function resolveOutlineFont(fontFamily = "sans-serif", fontWeight = "normal", fontStyle = "normal"): OutlineFont | null | undefined {
  // A single bundled name only: a font list such as "Arial, sans-serif" would silently
  // outline with a different face than the one shown on screen.
  const name = String(fontFamily).trim().replace(/^(["'])(.*)\1$/, "$2");
  if (!Object.hasOwn(FAMILY_FILE_BASE, name)) return null;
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

export function createTextOutlinePathData(element: TextOutlineElement): string {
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

  return path.commands.length ? path.toPathData(6) : "";
}
