// Reads the installed font files that laser text outlines need. Only Chromium exposes them
// (Local Font Access) and only after the user grants permission; other browsers leave them unread
// and the planner then reports the font with a stable error code.
import { hasOutlineFont, outlineFamilyName, registerSystemOutlineFont } from "../core/text-to-path.js";

// Raw font bytes keyed like the core registry, kept so a job can carry them to the server.
const fileBytes = new Map();

function fontKey(element) {
  return `${outlineFamilyName(element.fontFamily)}|${element.fontWeight ?? "normal"}|${element.fontStyle ?? "normal"}`;
}

function styleMatches(style, fontWeight, fontStyle) {
  const text = String(style ?? "");
  return /bold/i.test(text) === (fontWeight === "bold") && /italic|oblique/i.test(text) === (fontStyle === "italic");
}

function bytesToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let index = 0; index < bytes.length; index += 8192) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 8192));
  }
  return btoa(binary);
}

// Reads the font file of each system font used by the text elements that is not read yet.
export async function prepareSystemOutlineFonts(elements, api = globalThis) {
  const wanted = new Map();
  for (const element of elements) {
    if (element.type !== "text" || hasOutlineFont(element.fontFamily ?? "sans-serif")) continue;
    const key = fontKey(element);
    if (!fileBytes.has(key) && !wanted.has(key)) wanted.set(key, element);
  }
  if (wanted.size === 0 || typeof api.queryLocalFonts !== "function") return;

  let installed;
  try {
    installed = await api.queryLocalFonts();
  } catch {
    return;
  }
  for (const [key, element] of wanted) {
    const family = outlineFamilyName(element.fontFamily);
    const fontWeight = element.fontWeight ?? "normal";
    const fontStyle = element.fontStyle ?? "normal";
    const match = installed.find((font) => font.family === family && styleMatches(font.style, fontWeight, fontStyle));
    if (!match) continue;
    try {
      const bytes = await (await match.blob()).arrayBuffer();
      registerSystemOutlineFont(family, fontWeight, fontStyle, bytes);
      fileBytes.set(key, bytes);
    } catch {
      // The planner reports the font as unreadable with its stable error code.
    }
  }
}

// Font files for the system fonts a job uses, so the server plans the same outlines.
export function systemOutlineFontPayload(elements, skipKeys = new Set()) {
  const entries = new Map();
  for (const element of elements) {
    if (element.type !== "text") continue;
    const key = fontKey(element);
    if (!fileBytes.has(key) || entries.has(key) || skipKeys.has(key)) continue;
    entries.set(key, {
      fontFamily: outlineFamilyName(element.fontFamily),
      fontWeight: element.fontWeight ?? "normal",
      fontStyle: element.fontStyle ?? "normal",
      dataBase64: bytesToBase64(fileBytes.get(key))
    });
  }
  return [...entries.values()];
}
