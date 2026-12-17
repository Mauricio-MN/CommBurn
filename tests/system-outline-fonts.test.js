import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  createTextOutlinePathData,
  hasSystemOutlineFont,
  registerSystemOutlineFont,
  registerSystemOutlineFontPayload
} from "../src/core/text-to-path.js";
import { prepareSystemOutlineFonts, systemOutlineFontPayload } from "../src/ui/system-outline-fonts.js";

const fontFile = new URL("../src/core/fonts/DejaVuSans.woff", import.meta.url);

async function readFontBytes() {
  const buffer = await readFile(fontFile);
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
}

function textElement(fontFamily, extra = {}) {
  return { type: "text", xMm: 0, yMm: 10, text: "Ação", fontSizeMm: 8, fontFamily, ...extra };
}

function assertErrorCode(code) {
  return (error) => error.code === code;
}

test("a registered system font file produces the same outline as the bundled face", async () => {
  registerSystemOutlineFont("Test Sans", "normal", "normal", await readFontBytes());

  assert.equal(hasSystemOutlineFont("Test Sans"), true);
  assert.equal(
    createTextOutlinePathData(textElement("Test Sans")),
    createTextOutlinePathData(textElement("sans-serif"))
  );
});

test("a system font style that was not registered stays rejected with its stable code", async () => {
  registerSystemOutlineFont("Test Sans", "normal", "normal", await readFontBytes());

  assert.throws(
    () => createTextOutlinePathData(textElement("Test Sans", { fontWeight: "bold" })),
    assertErrorCode("grbl.unsupportedTextFont")
  );
});

test("bytes that are not a font file are rejected with the unreadable-font code", () => {
  assert.throws(
    () => registerSystemOutlineFont("Broken Sans", "normal", "normal", new ArrayBuffer(16)),
    assertErrorCode("grbl.unreadableTextFont")
  );
  assert.equal(hasSystemOutlineFont("Broken Sans"), false);
});

test("a job payload registers its system fonts for the server", async () => {
  const dataBase64 = Buffer.from(await readFontBytes()).toString("base64");
  registerSystemOutlineFontPayload([{ fontFamily: "Payload Sans", fontWeight: "normal", fontStyle: "normal", dataBase64 }]);

  assert.equal(hasSystemOutlineFont("Payload Sans"), true);
  assert.throws(() => registerSystemOutlineFontPayload("not an array"), TypeError);
  assert.throws(
    () => registerSystemOutlineFontPayload([{ fontFamily: "Bad Payload", fontWeight: "normal", fontStyle: "normal", dataBase64: "%%%" }]),
    assertErrorCode("grbl.unreadableTextFont")
  );
});

test("the interface reads the matching installed face, including bold", async () => {
  const bytes = await readFontBytes();
  const element = textElement("Fake Mono", { fontWeight: "bold" });
  const api = {
    queryLocalFonts: async () => [
      { family: "Fake Mono", style: "Regular", blob: async () => new Blob([bytes]) },
      { family: "Fake Mono", style: "Bold", blob: async () => new Blob([bytes]) }
    ]
  };

  await prepareSystemOutlineFonts([element], api);

  assert.ok(createTextOutlinePathData(element).length > 0);
  assert.deepEqual(
    systemOutlineFontPayload([element]).map(({ fontFamily, fontWeight, fontStyle }) => [fontFamily, fontWeight, fontStyle]),
    [["Fake Mono", "bold", "normal"]]
  );
});

test("a denied or missing font API leaves the system font unread with the explicit error", async () => {
  const denied = {
    queryLocalFonts: async () => {
      throw new DOMException("Permission denied", "NotAllowedError");
    }
  };
  const element = textElement("Denied Sans");

  await prepareSystemOutlineFonts([element], denied);
  await prepareSystemOutlineFonts([element], {});

  assert.throws(() => createTextOutlinePathData(element), assertErrorCode("grbl.unsupportedTextFont"));
  assert.deepEqual(systemOutlineFontPayload([element]), []);
});
