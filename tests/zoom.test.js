import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import {
  ZOOM_DEFAULT,
  ZOOM_MAX,
  ZOOM_MIN,
  ZOOM_STEP,
  clampZoom,
  scrollDeltaToKeepAnchor,
  zoomByFactor,
  zoomPercent
} from "../src/ui/zoom.js";
import { createI18n } from "../src/core/i18n.js";
import { translateDom } from "../src/ui/dom-i18n.js";
import enCatalog from "../src/locales/en.js";
import ptBrCatalog from "../src/locales/pt-BR.js";
import { declarationsFor, fakeDomFromHtml, parseCssRules, parseElements } from "./helpers/structure.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(resolve(root, path), "utf8");

test("default zoom is 100 percent", () => {
  assert.equal(ZOOM_DEFAULT, 1);
  assert.equal(zoomPercent(ZOOM_DEFAULT), "100%");
});

test("clampZoom keeps the level inside the supported range", () => {
  assert.equal(clampZoom(ZOOM_MIN / 10), ZOOM_MIN);
  assert.equal(clampZoom(ZOOM_MAX * 10), ZOOM_MAX);
  assert.equal(clampZoom(2.5), 2.5);
});

test("clampZoom falls back to the default for non-finite input", () => {
  assert.equal(clampZoom(Number.NaN), ZOOM_DEFAULT);
  assert.equal(clampZoom(Number.POSITIVE_INFINITY), ZOOM_DEFAULT);
  assert.equal(clampZoom(undefined), ZOOM_DEFAULT);
});

test("zoomByFactor applies the factor and clamps the result", () => {
  assert.equal(zoomByFactor(1, ZOOM_STEP), ZOOM_STEP);
  assert.equal(zoomByFactor(ZOOM_MAX, ZOOM_STEP), ZOOM_MAX);
  assert.equal(zoomByFactor(ZOOM_MIN, 1 / ZOOM_STEP), ZOOM_MIN);
});

test("repeated zoom in and out returns to the default within rounding", () => {
  let level = ZOOM_DEFAULT;
  for (let step = 0; step < 3; step += 1) level = zoomByFactor(level, ZOOM_STEP);
  for (let step = 0; step < 3; step += 1) level = zoomByFactor(level, 1 / ZOOM_STEP);
  assert.ok(Math.abs(level - ZOOM_DEFAULT) < 1e-9);
});

test("zoomPercent rounds to whole percent", () => {
  assert.equal(zoomPercent(0.1), "10%");
  assert.equal(zoomPercent(1.256), "126%");
  assert.equal(zoomPercent(ZOOM_MAX), "1600%");
});

test("scrollDeltaToKeepAnchor keeps the anchored point under the pointer", () => {
  // Content was 200 px starting at 100; the pointer sits at 25% of it (x = 150).
  // After zoom the content is 800 px and starts at 50 (centred); the same point is at 250.
  const delta = scrollDeltaToKeepAnchor(150, { start: 100, size: 200 }, { start: 50, size: 800 });
  assert.equal(delta, 100);
  const pointAfter = 50 + 0.25 * 800;
  assert.equal(pointAfter - delta, 150);
});

test("scrollDeltaToKeepAnchor returns zero when nothing was laid out before", () => {
  assert.equal(scrollDeltaToKeepAnchor(10, { start: 0, size: 0 }, { start: 0, size: 300 }), 0);
  assert.equal(scrollDeltaToKeepAnchor(10, { start: 0, size: Number.NaN }, { start: 0, size: 300 }), 0);
});

test("scrollDeltaToKeepAnchor is zero when the content does not move under the anchor", () => {
  assert.equal(scrollDeltaToKeepAnchor(50, { start: 0, size: 100 }, { start: 0, size: 100 }), 0);
});

test("zoom controls exist once and receive their labels in both locales", () => {
  const html = read("index.html");
  const ids = parseElements(html)
    .map((element) => element.attributes.id)
    .filter(Boolean);
  for (const id of ["zoom-out", "zoom-reset", "zoom-in"]) {
    assert.equal(ids.filter((candidate) => candidate === id).length, 1, `#${id} must exist exactly once`);
  }

  const catalogs = { en: enCatalog, "pt-BR": ptBrCatalog };
  const expected = {
    en: { zoomIn: "Zoom in", zoomOut: "Zoom out", zoomReset: "Reset zoom to 100%" },
    "pt-BR": { zoomIn: "Aumentar zoom", zoomOut: "Reduzir zoom", zoomReset: "Voltar o zoom para 100%" }
  };
  for (const locale of ["en", "pt-BR"]) {
    const dom = fakeDomFromHtml(html);
    const i18n = createI18n({ locale, catalogs, fallbackLocale: "en" });
    translateDom(dom, i18n);
    assert.equal(dom.byId("zoom-in").getAttribute("title"), expected[locale].zoomIn);
    assert.equal(dom.byId("zoom-in").getAttribute("aria-label"), expected[locale].zoomIn);
    assert.equal(dom.byId("zoom-out").getAttribute("title"), expected[locale].zoomOut);
    assert.equal(dom.byId("zoom-reset").getAttribute("title"), expected[locale].zoomReset);
    const group = dom.elements.find(
      (element) => element.attributes.get("data-i18n-aria-label") === "ui.canvas.zoomGroup"
    );
    assert.ok(group, "zoom group must carry its localized aria label");
    assert.equal(group.getAttribute("aria-label"), i18n.t("ui.canvas.zoomGroup"));
    assert.notEqual(group.getAttribute("aria-label"), "ui.canvas.zoomGroup");
  }
});

test("both locale catalogs define the zoom labels", () => {
  for (const catalog of [enCatalog, ptBrCatalog]) {
    for (const key of ["zoomGroup", "zoomIn", "zoomOut", "zoomReset", "panView"]) {
      assert.equal(typeof catalog.ui.canvas[key], "string", `catalog is missing ui.canvas.${key}`);
      assert.ok(catalog.ui.canvas[key].length > 0);
    }
  }
});

test("the drawing frame is not clamped to the stage width", () => {
  // A clamped frame would stop the zoomed drawing from overflowing into the scrollable stage.
  const declarations = declarationsFor(parseCssRules(read("src/styles.css")), ".board-frame");
  assert.ok(declarations, ".board-frame rule must exist");
  assert.equal(declarations["max-width"], undefined);
});
