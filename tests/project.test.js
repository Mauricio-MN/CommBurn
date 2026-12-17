import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createDocument } from "../src/core/document.js";
import { inspectProjectSource, parseProject, serializeProject } from "../src/core/project.js";
import { convertProjectEnvelope, CURRENT_PROJECT_VERSION, inspectProjectCorrections } from "../src/core/project-conversions.js";
import { renderSvg } from "../src/core/document.js";

test("editable projects round-trip document dimensions, origin, layers, and objects", () => {
  const document = createDocument({
    widthMm: 180,
    heightMm: 120,
    origin: { corner: "bottom-right", flipX: true, flipY: false },
    layers: [{
      id: "fill",
      name: "Preenchimento",
      operation: "fill",
      fillSpacingMm: 0.4,
      fillAlgorithm: "crosshatch",
      objectOrder: "center-out",
      color: "#32a77f"
    }],
    elements: [{ id: "frame", type: "rect", xMm: 10, yMm: 12, widthMm: 40, heightMm: 30, layerId: "fill" }]
  });
  const serialized = serializeProject(document);
  const parsed = parseProject(serialized);

  assert.deepEqual(parsed, document);
  assert.equal(JSON.parse(serialized).format, "commburn-project");
  assert.equal(JSON.parse(serialized).version, CURRENT_PROJECT_VERSION);
  assert.equal(JSON.parse(serialized).units, "mm");
});

test("projects larger than the former 50 MB limit still save and reopen", () => {
  const largeText = "a".repeat(60 * 1024 * 1024);
  const document = createDocument({
    widthMm: 180,
    heightMm: 120,
    elements: [{ id: "big", type: "text", xMm: 10, yMm: 20, text: largeText, fontSizeMm: 4 }]
  });
  const parsed = parseProject(serializeProject(document));

  assert.equal(parsed.elements[0].text.length, largeText.length);
});

test("version 1 editable projects migrate to the current version without visual or model loss", async () => {
  const legacySource = await readFile(new URL("./fixtures/project-v1.json", import.meta.url), "utf8");
  const legacyEnvelope = JSON.parse(legacySource);
  const convertedEnvelope = convertProjectEnvelope(legacyEnvelope);
  const expectedDocument = createDocument(legacyEnvelope.document);
  const convertedDocument = parseProject(legacySource);
  const serializedAgain = JSON.parse(serializeProject(convertedDocument));

  assert.equal(convertedEnvelope.version, CURRENT_PROJECT_VERSION);
  assert.equal(convertedEnvelope.units, "mm");
  assert.deepEqual(convertedDocument, expectedDocument);
  assert.equal(renderSvg(convertedDocument), renderSvg(expectedDocument));
  assert.equal(serializedAgain.version, CURRENT_PROJECT_VERSION);
  assert.equal(serializedAgain.units, "mm");
});

test("version 2 editable projects migrate with regular text and identical SVG", async () => {
  const legacySource = await readFile(new URL("./fixtures/project-v2.json", import.meta.url), "utf8");
  const legacyEnvelope = JSON.parse(legacySource);
  const convertedDocument = parseProject(legacySource);
  const expectedDocument = createDocument(legacyEnvelope.document);

  assert.equal(convertedDocument.elements[0].fontWeight, "normal");
  assert.equal(convertedDocument.elements[0].fontStyle, "normal");
  assert.deepEqual(convertedDocument, expectedDocument);
  assert.equal(renderSvg(convertedDocument), renderSvg(expectedDocument));
  assert.equal(JSON.parse(serializeProject(convertedDocument)).version, CURRENT_PROJECT_VERSION);
});

test("version 3 projects migrate without changing model, SVG, or fill settings", async () => {
  const source = await readFile(new URL("./fixtures/project-v3.json", import.meta.url), "utf8");
  const envelope = JSON.parse(source);
  const expected = createDocument(envelope.document);
  const migrated = parseProject(source);
  assert.equal(convertProjectEnvelope(envelope).version, CURRENT_PROJECT_VERSION);
  assert.deepEqual(migrated, expected);
  assert.equal(renderSvg(migrated), renderSvg(expected));
  assert.deepEqual(parseProject(serializeProject(migrated)), expected);
});

test("version 4 text migrates to proportional stretch without changing its SVG or model", async () => {
  const source = await readFile(new URL("./fixtures/project-v4.json", import.meta.url), "utf8");
  const envelope = JSON.parse(source);
  const expected = createDocument(envelope.document);
  const migrated = parseProject(source);
  assert.equal(convertProjectEnvelope(envelope).version, 5);
  assert.equal(migrated.elements[1].stretchX, 1);
  assert.deepEqual(migrated, expected);
  assert.equal(renderSvg(migrated), renderSvg(expected));
});

test("stretched text round-trips and renders a horizontal scale", () => {
  const document = createDocument({
    widthMm: 60,
    heightMm: 30,
    elements: [{ id: "label", type: "text", xMm: 4, yMm: 15, text: "Wide", fontSizeMm: 6, stretchX: 1.5 }]
  });
  const parsed = parseProject(serializeProject(document));

  assert.equal(parsed.elements[0].stretchX, 1.5);
  assert.match(renderSvg(parsed), /scale\(1\.5 1\)/);
});

test("bold and italic text round-trips through the project format", () => {
  const document = createDocument({
    widthMm: 60,
    heightMm: 30,
    elements: [{ id: "label", type: "text", xMm: 4, yMm: 15, text: "Bold", fontSizeMm: 6, fontWeight: "bold", fontStyle: "italic" }]
  });
  const parsed = parseProject(serializeProject(document));

  assert.equal(parsed.elements[0].fontWeight, "bold");
  assert.equal(parsed.elements[0].fontStyle, "italic");
  assert.match(renderSvg(parsed), /font-weight="bold" font-style="italic"/);
});

test("project conversion rejects future versions instead of rewriting unknown data", () => {
  assert.throws(() => convertProjectEnvelope({
    format: "commburn-project",
    version: CURRENT_PROJECT_VERSION + 1,
    units: "mm",
    document: {}
  }), { code: "project.unsupportedFormat" });
});

test("editable project loading rejects malformed, unknown, and invalid documents", () => {
  assert.throws(() => parseProject("{"), (error) => {
    assert.ok(error instanceof TypeError);
    assert.equal(error.code, "project.invalidJson");
    assert.ok(error.cause instanceof SyntaxError);
    return true;
  });
  assert.throws(() => parseProject(JSON.stringify({ format: "other", version: 1, document: {} })), /Unknown CommBurn project/);
  assert.throws(() => parseProject(JSON.stringify({
    format: "commburn-project",
    version: 1,
    document: { widthMm: 0 }
  })), /greater than zero/);
  assert.throws(() => parseProject(null), /must be a JSON string/);
});

test("known per-version tolerances are listed as corrections before loading", async () => {
  const legacySource = await readFile(new URL("./fixtures/project-v1.json", import.meta.url), "utf8");
  const inspected = inspectProjectSource(legacySource);
  assert.equal(inspected.version, 1);
  assert.deepEqual(inspected.corrections.map(({ fromVersion, toVersion }) => [fromVersion, toVersion]),
    [[1, 2], [2, 3], [3, 4], [4, 5]]);
  assert.ok(inspected.corrections.every(({ code }) => code.startsWith("project.correction.")));

  const current = serializeProject(createDocument({ widthMm: 60, heightMm: 30 }));
  assert.deepEqual(inspectProjectSource(current), { version: CURRENT_PROJECT_VERSION, corrections: [] });
});

test("declared non-millimetre units are not a known tolerance of any version", () => {
  for (const version of [1, 2, 3, 4, 5]) {
    assert.throws(() => inspectProjectCorrections({
      format: "commburn-project", version, units: "inch", document: {}
    }), { code: "project.unsupportedFormat" });
    assert.throws(() => convertProjectEnvelope({
      format: "commburn-project", version, units: "inch", document: {}
    }), { code: "project.unsupportedFormat" });
  }
});
