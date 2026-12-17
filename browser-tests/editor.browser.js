import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { chromium } from "playwright";
import { startServer } from "../server.mjs";
import { renderGrblJob, renderSvg } from "../src/core/document.js";
import { serializeProject } from "../src/core/project.js";

const DEPTH = 5;
const OBJECT_COUNT = 4 ** DEPTH;
const ACTION_TIMEOUT_MS = 15_000;

function squareTree(depth) {
  if (depth === 0) return '<path d="M0 0 L1 0 L1 1 L0 1 Z"/>';
  const step = 2 ** depth;
  const branch = squareTree(depth - 1);
  return [[0, 0], [step, 0], [0, step], [step, step]]
    .map(([x, y]) => `<g transform="translate(${x} ${y})">${branch}</g>`).join("");
}

function fixtureSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="80mm" height="80mm" viewBox="0 0 80 80"><g fill="none" stroke="#222222">${squareTree(DEPTH)}</g></svg>`;
}

let server;
let browser;
before(async () => {
  server = await startServer({ port: 0 });
  browser = await chromium.launch({
    headless: true,
    timeout: ACTION_TIMEOUT_MS,
    ...(process.env.COMMBURN_BROWSER_PATH ? { executablePath: process.env.COMMBURN_BROWSER_PATH } : {})
  });
}, { timeout: 30_000 });

after(async () => {
  try {
    if (browser) await browser.close();
  } finally {
    if (server) await server.close();
  }
}, { timeout: 15_000 });

async function saveDocument(page) {
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: ACTION_TIMEOUT_MS }),
    page.locator("#save-project").click()
  ]);
  return JSON.parse(await readFile(await download.path(), "utf8")).document;
}

async function layerGlow(page) {
  await page.locator("[data-layer-select]").first().click();
  const image = page.locator("svg.artboard > image.layer-glow");
  await image.waitFor({ state: "attached", timeout: ACTION_TIMEOUT_MS });
  return image.evaluate(async (node) => {
    const bitmap = new Image();
    bitmap.src = node.getAttribute("href");
    await bitmap.decode();
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d");
    context.drawImage(bitmap, 0, 0);
    const pixels = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
    let opaque = 0;
    for (let index = 3; index < pixels.length; index += 4) if (pixels[index]) opaque += 1;
    return { x: Number(node.getAttribute("x")), y: Number(node.getAttribute("y")), opaque };
  });
}

test("text font picker previews fonts, scrolls through cached families, and supports keyboard selection", { timeout: 30_000 }, async (t) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  t.after(() => context.close());
  const cachedFamilies = Array.from({ length: 60 }, (_, index) => `Cached Font ${String(index + 1).padStart(2, "0")}`);
  await context.addInitScript((families) => {
    localStorage.setItem("commburn.systemFontFamilies.v1", JSON.stringify(families));
  }, cachedFamilies);
  const page = await context.newPage();
  page.setDefaultTimeout(ACTION_TIMEOUT_MS);
  await page.goto(server.url, { waitUntil: "load" });

  const input = page.locator("#font-family");
  await input.focus();
  const listbox = page.locator("#font-family-options");
  await listbox.waitFor({ state: "visible" });
  assert.equal(await input.getAttribute("role"), "combobox");
  assert.equal(await input.getAttribute("aria-expanded"), "true");
  assert.equal(await listbox.getAttribute("role"), "listbox");
  assert.ok(await listbox.locator('[role="option"]').count() >= cachedFamilies.length);
  const scroll = await listbox.evaluate((element) => ({
    height: element.clientHeight,
    contentHeight: element.scrollHeight,
    overflow: getComputedStyle(element).overflowY
  }));
  assert.equal(scroll.overflow, "auto");
  assert.ok(scroll.contentHeight > scroll.height, "font list has a bounded, scrollable viewport");
  const firstPreview = listbox.locator(".font-picker-preview").first();
  const lastOption = listbox.locator('[role="option"]').last();
  const lastPreview = lastOption.locator(".font-picker-preview");
  await page.waitForFunction((node) => node?.dataset.warmed === "true", await firstPreview.elementHandle());
  assert.equal(await lastPreview.getAttribute("data-warmed"), null, "off-screen font previews are not loaded eagerly");
  await lastOption.scrollIntoViewIfNeeded();
  await page.waitForFunction((node) => node?.dataset.warmed === "true", await lastPreview.elementHandle());

  await input.fill("Cached Font 60");
  assert.equal(await listbox.locator('[role="option"]').count(), 1);
  await input.press("ArrowDown");
  await input.press("Enter");
  assert.equal(await input.inputValue(), "Cached Font 60");
  assert.equal(await input.getAttribute("aria-expanded"), "false");
});

test("sidebar navigation and compact layers keep settings accessible across screen sizes", { timeout: 30_000 }, async (t) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(ACTION_TIMEOUT_MS);
  await page.goto(server.url, { waitUntil: "load" });
  await page.locator("#svg-file-input").setInputFiles({
    name: "layers.commburn.json", mimeType: "application/json",
    buffer: Buffer.from(serializeProject({
      widthMm: 100, heightMm: 80,
      layers: [{ id: "cut", name: "Cut", operation: "cut", powerPercent: 40 }, { id: "fill", name: "Fill", operation: "fill", powerPercent: 20 }],
      elements: [
        { id: "a", type: "rect", xMm: 5, yMm: 5, widthMm: 10, heightMm: 10, layerId: "cut" },
        { id: "b", type: "rect", xMm: 30, yMm: 10, widthMm: 10, heightMm: 10, layerId: "fill" }
      ]
    }))
  });
  const cut = page.locator('#layers-list [data-layer-id="cut"]');
  const fill = page.locator('#layers-list [data-layer-id="fill"]');
  await cut.waitFor();
  assert.equal(await cut.locator(".layer-settings").isVisible(), true);
  assert.equal(await fill.locator(".layer-settings").isVisible(), false);
  assert.match(await fill.locator(".layer-summary").textContent(), /20%/);
  assert.equal(await fill.locator('[data-layer-property="enabled"]').isVisible(), true);
  await fill.locator("[data-layer-select]").click();
  assert.equal(await cut.locator(".layer-settings").isVisible(), false);
  assert.equal(await fill.locator(".layer-settings").isVisible(), true);
  await page.locator("#language-select").selectOption("pt-BR");
  assert.match(await fill.locator(".layer-adaptive-hint").textContent(), /0,05 mm/);
  const algorithm = fill.locator('[data-layer-property="fillAlgorithm"]');
  assert.equal(await algorithm.locator("option").count(), 11);
  await algorithm.selectOption("vertical-unidirectional");
  assert.equal(await fill.locator('[data-layer-property="fillAlgorithm"]').inputValue(), "vertical-unidirectional");
  await page.locator("#language-select").selectOption("en");
  assert.match(await fill.locator(".layer-summary").textContent(), /Fill/);
  assert.match(await fill.locator(".layer-adaptive-hint").textContent(), /0\.05 mm/);
  assert.match(await page.locator(".sidebar-nav").getAttribute("aria-label"), /section/i);
  await page.locator('.sidebar-nav a[href="#machine-panel"]').click();
  assert.ok(await page.locator(".sidebar").evaluate((sidebar) => sidebar.scrollTop > 0));
  assert.equal(await page.locator("#machine-panel").isVisible(), true);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('.sidebar-nav a[href="#sidebar-layers"]').click();
  assert.equal(await fill.locator('[data-layer-property="fillAlgorithm"]').isVisible(), true);
  const overflow = await page.locator(".sidebar").evaluate((sidebar) => sidebar.scrollWidth - sidebar.clientWidth);
  assert.ok(overflow <= 1, `sidebar overflows horizontally by ${overflow}px`);
});

test("layer move controls reorder the saved layer list", { timeout: 30_000 }, async (t) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  t.after(() => context.close());
  await context.addInitScript(() => {
    Object.defineProperty(window, "showSaveFilePicker", { value: undefined, configurable: true });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(ACTION_TIMEOUT_MS);
  await page.goto(server.url, { waitUntil: "load" });
  await page.locator("#svg-file-input").setInputFiles({
    name: "layer-order.commburn.json", mimeType: "application/json",
    buffer: Buffer.from(serializeProject({
      widthMm: 40, heightMm: 30,
      layers: [{ id: "first", name: "First" }, { id: "second", name: "Second" }],
      elements: []
    }))
  });

  const firstLayer = page.locator('#layers-list [data-layer-id="first"]');
  const secondLayer = page.locator('#layers-list [data-layer-id="second"]');
  assert.equal(await firstLayer.locator('[data-layer-move="up"]').isDisabled(), true);
  assert.equal(await secondLayer.locator('[data-layer-move="down"]').isDisabled(), true);
  await firstLayer.locator('[data-layer-move="down"]').click();
  assert.equal(await firstLayer.locator("[data-layer-select]").evaluate((button) => button === document.activeElement), true);
  assert.deepEqual(
    await page.locator("#layers-list [data-layer-id]").evaluateAll((items) => items.map((item) => item.dataset.layerId)),
    ["second", "first"]
  );
  const savedDocument = await saveDocument(page);
  assert.deepEqual(savedDocument.layers.map(({ id }) => id), ["second", "first"]);
});

test("decorative fill choices generate the same preview and G-code as the saved project", { timeout: 30_000 }, async (t) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  t.after(() => context.close());
  await context.addInitScript(() => {
    Object.defineProperty(window, "showSaveFilePicker", { value: undefined, configurable: true });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(ACTION_TIMEOUT_MS);
  await page.goto(server.url, { waitUntil: "load" });
  await page.locator("#language-select").selectOption("en");
  await page.locator("#svg-file-input").setInputFiles({
    name: "pattern.commburn.json", mimeType: "application/json",
    buffer: Buffer.from(serializeProject({
      widthMm: 50, heightMm: 40,
      layers: [{ id: "fill", operation: "fill", fillSpacingMm: 2 }],
      elements: [
        { id: "box", type: "rect", xMm: 5, yMm: 5, widthMm: 20, heightMm: 20, layerId: "fill" },
        { id: "small", type: "rect", xMm: 30, yMm: 5, widthMm: 1.28, heightMm: 0.23, layerId: "fill" }
      ]
    }))
  });
  const selector = page.locator('[data-layer-property="fillAlgorithm"]');
  await selector.waitFor({ state: "visible" });
  for (const algorithm of ["inset", "squares", "zigzag", "hilbert"]) {
    await selector.selectOption(algorithm);
    await page.locator("#preview-machine-job").click();
    await page.locator("#machine-preview-dialog").waitFor({ state: "visible" });
    const gcode = await page.locator("#machine-preview-code").textContent();
    assert.ok(await page.locator("#machine-path-preview path").count() > 0, algorithm);
    const time = await page.locator("#machine-preview-time").textContent();
    assert.match(time, /Estimated total time:.*simulated limits, not measured/);
    assert.match(time, /fill:.*travel:.*unknown initial travel excluded/);
    await page.locator("#machine-preview-dialog .dialog-close").click();
    const saved = await saveDocument(page);
    assert.equal(saved.layers[0].fillAlgorithm, algorithm);
    assert.equal(gcode, renderGrblJob(saved, {
      maxSpindleSpeed: 1000, laserPowerMode: "M4", startFrom: "absolute", startAnchor: "top-left"
    }));
  }
});

test("changing layer order retains job markers and preview with an unfillable object", { timeout: 30_000 }, async (t) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  t.after(() => context.close());
  await context.addInitScript(() => {
    Object.defineProperty(window, "showSaveFilePicker", { value: undefined, configurable: true });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(ACTION_TIMEOUT_MS);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(server.url, { waitUntil: "load" });
  const documentModel = {
    widthMm: 100, heightMm: 60,
    layers: [{ id: "fill", operation: "fill", fillSpacingMm: 1 }],
    elements: [
      { id: "far", type: "rect", xMm: 60, yMm: 20, widthMm: 4, heightMm: 4, layerId: "fill" },
      { id: "line", type: "path", xMm: 1, yMm: 1, widthMm: 10, heightMm: 0, pathData: "M0 0 L10 0", layerId: "fill" },
      { id: "near", type: "rect", xMm: 5, yMm: 5, widthMm: 4, heightMm: 4, layerId: "fill" }
    ]
  };
  await page.locator("#svg-file-input").setInputFiles({
    name: "ordering.commburn.json", mimeType: "application/json",
    buffer: Buffer.from(serializeProject(documentModel))
  });
  const marker = page.locator('#job-markers circle[fill="#1f9d55"]');
  await page.waitForFunction(() => Number(document.querySelector('#job-markers circle[fill="#1f9d55"]')?.getAttribute("cx")) === 60);
  await page.locator('[data-layer-property="objectOrder"]').selectOption("nearest");
  await page.waitForFunction(() => Number(document.querySelector('#job-markers circle[fill="#1f9d55"]')?.getAttribute("cx")) === 5);
  assert.equal(await marker.count(), 1);
  await page.locator("#preview-machine-job").click();
  await page.locator("#machine-preview-dialog").waitFor({ state: "visible" });
  assert.match(await page.locator("#machine-preview-code").textContent(), /G1 X/);
  assert.deepEqual(errors, []);
  await page.locator("#machine-preview-dialog .dialog-close").click();
  const saved = await saveDocument(page);
  assert.equal(saved.layers[0].objectOrder, "nearest");
  assert.deepEqual(saved.elements.map(({ id }) => id), ["far", "line", "near"]);
});

async function scrollSidebarWithoutRedraw(page) {
  await page.locator(".stage").evaluate(async (stage) => {
    window.testStageMutations = 0;
    window.testStageResizes = 0;
    window.testStageObserver = new MutationObserver((records) => {
      window.testStageMutations += records.filter((record) => {
        const element = record.target.nodeType === Node.ELEMENT_NODE ? record.target : record.target.parentElement;
        return !element?.closest("#job-markers");
      }).length;
    });
    window.testStageObserver.observe(stage, { attributes: true, characterData: true, childList: true, subtree: true });
    window.testStageResizeObserver = new ResizeObserver(() => { window.testStageResizes += 1; });
    window.testStageResizeObserver.observe(stage);
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    window.testStageResizes = 0;
    window.testStageMutations = 0;
  });
  const sidebar = page.locator(".sidebar");
  await sidebar.evaluate((element) => { element.scrollTop = 0; });
  const box = await sidebar.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + 100);
  for (let index = 0; index < 5; index += 1) await page.mouse.wheel(0, 250);
  await page.waitForFunction(() => document.querySelector(".sidebar").scrollTop > 0, null, { timeout: ACTION_TIMEOUT_MS });
  assert.deepEqual(await page.evaluate(() => {
    window.testStageObserver.disconnect();
    window.testStageResizeObserver.disconnect();
    return { mutations: window.testStageMutations, resizes: window.testStageResizes };
  }), { mutations: 0, resizes: 0 }, "scrolling must not modify or resize the stage");
}

async function startDrag(page) {
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press("Control+A");
  await page.locator('button[data-tool="transform"]').click();
  const first = page.locator("#objects [data-id]").nth(255);
  await first.scrollIntoViewIfNeeded();
  const box = await first.boundingBox();
  assert.ok(box && box.width > 0 && box.height > 0);
  const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.locator("#artboard").evaluate((svg) => {
    svg.addEventListener("pointerdown", (event) => { svg.dataset.testPointerId = String(event.pointerId); }, { once: true });
  });
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 18, start.y + 12);
  await page.waitForFunction((count) => {
    const images = document.querySelectorAll("#objects .raster-selection");
    const hidden = document.querySelectorAll('#objects [data-id][style*="visibility: hidden"]');
    return images.length === 1 && hidden.length === count;
  }, OBJECT_COUNT, { timeout: ACTION_TIMEOUT_MS });
  const transform = await page.locator("#objects .raster-selection").getAttribute("transform");
  const match = /^translate\(([-\d.e]+) ([-\d.e]+)\)$/.exec(transform);
  assert.ok(match, `Unexpected raster transform: ${transform}`);
  const pointerId = Number(await page.locator("#artboard").getAttribute("data-test-pointer-id"));
  assert.ok(Number.isInteger(pointerId) && pointerId > 0);
  return { dx: Number(match[1]), dy: Number(match[2]), pointerId };
}

function assertMoved(beforeDocument, afterDocument, dx, dy) {
  assert.equal(afterDocument.elements.length, OBJECT_COUNT);
  const { elements: beforeElements, ...beforeRest } = beforeDocument;
  const { elements: afterElements, ...afterRest } = afterDocument;
  assert.deepEqual(afterRest, beforeRest);
  for (let index = 0; index < OBJECT_COUNT; index += 1) {
    const before = beforeElements[index];
    const after = afterElements[index];
    assert.ok(Math.abs(after.xMm - before.xMm - dx) < 1e-8, `${before.id} X`);
    assert.ok(Math.abs(after.yMm - before.yMm - dy) < 1e-8, `${before.id} Y`);
    const { xMm: ignoredX1, yMm: ignoredY1, ...beforeRest } = before;
    const { xMm: ignoredX2, yMm: ignoredY2, ...afterRest } = after;
    assert.deepEqual(afterRest, beforeRest, `${before.id} data`);
  }
}

test("recursive SVG stays editable through layer glow, raster drag, undo and cancellation", { timeout: 90_000 }, async (t) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  t.after(() => context.close());
  await context.addInitScript(() => {
    Object.defineProperty(window, "showSaveFilePicker", { value: undefined, configurable: true });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(ACTION_TIMEOUT_MS);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    const url = message.location().url;
    if (message.type() === "error" && url !== `${server.url}/favicon.ico`) errors.push(`${message.text()} (${url})`);
  });
  await page.goto(server.url, { waitUntil: "load", timeout: ACTION_TIMEOUT_MS });
  assert.equal(await page.locator("#objects [data-id]").count(), 0);
  await scrollSidebarWithoutRedraw(page);
  await page.locator("#svg-file-input").setInputFiles({
    name: "recursive-tree.svg", mimeType: "image/svg+xml", buffer: Buffer.from(fixtureSvg())
  });
  await page.locator("#svg-import-dialog").waitFor({ state: "visible" });
  await page.locator("#svg-import-mode").selectOption("editable");
  await page.locator('#svg-import-dialog button[value="import"]').click();
  await page.waitForFunction((count) => document.querySelectorAll("#objects [data-id]").length === count,
    OBJECT_COUNT, { timeout: ACTION_TIMEOUT_MS });
  const original = await saveDocument(page);
  assert.equal(original.elements.length, OBJECT_COUNT);
  assert.ok(original.elements.every((element) => element.type === "path"));

  const firstGlow = await layerGlow(page);
  assert.ok(firstGlow.opaque > 0, "layer raster must contain visible pixels");
  assert.deepEqual(await saveDocument(page), original, "glow must not alter the editable project");

  const beforeSelection = await page.locator("#artboard").screenshot({ animations: "disabled" });
  assert.equal(await page.locator("#objects [data-id].selected").count(), 0);
  await scrollSidebarWithoutRedraw(page);
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press("Control+A");
  await page.locator("#artboard > .selection-glow").waitFor({ state: "attached" });
  const selectionState = await page.locator("#artboard").evaluate((svg) => ({
    selected: svg.querySelectorAll("#objects [data-id].selected").length,
    filtered: [...svg.querySelectorAll("#objects [data-id].selected")]
      .filter((node) => getComputedStyle(node).filter !== "none").length,
    overlays: svg.querySelectorAll(":scope > .selection-glow").length,
    behind: Boolean(svg.querySelector(".selection-glow + #objects"))
  }));
  assert.deepEqual(selectionState, { selected: OBJECT_COUNT, filtered: 0, overlays: 1, behind: true });
  const afterSelection = await page.locator("#artboard").screenshot({ animations: "disabled" });
  const changedPixels = await page.evaluate(async ([before, after]) => {
    const read = async (data) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d");
      context.drawImage(image, 0, 0);
      return context.getImageData(0, 0, image.width, image.height).data;
    };
    const [a, b] = await Promise.all([read(before), read(after)]);
    let bluePixels = 0;
    for (let i = 0; i < a.length; i += 4) {
      if (b[i + 2] > b[i] + 10 && b[i + 2] - b[i] > a[i + 2] - a[i] + 5) bluePixels += 1;
    }
    return bluePixels;
  }, [beforeSelection.toString("base64"), afterSelection.toString("base64")]);
  assert.ok(changedPixels > 50, "selection glow must visibly add blue pixels");
  await scrollSidebarWithoutRedraw(page);
  assert.equal(await page.locator("#artboard > .selection-glow").count(), 1);
  assert.equal(await page.locator("#objects [data-id].selected").count(), OBJECT_COUNT);
  const blurBeforeZoom = Number(await page.locator("#artboard defs filter feGaussianBlur").getAttribute("stdDeviation"));
  await page.locator("#zoom-in").click();
  const blurAfterZoom = Number(await page.locator("#artboard defs filter feGaussianBlur").getAttribute("stdDeviation"));
  assert.ok(blurAfterZoom < blurBeforeZoom, "glow width must adapt to zoom");
  await page.locator("#zoom-reset").click();
  assert.deepEqual(await saveDocument(page), original, "sidebar scrolling must not change the document");

  await page.locator("#add-document-tab").click();
  assert.equal(await page.locator("#objects [data-id]").count(), 0);
  assert.equal(await page.locator("#artboard > .selection-glow").count(), 0);
  await scrollSidebarWithoutRedraw(page);
  await page.locator('[data-tab-id="tab-1"]').click();
  await page.locator("#artboard > .selection-glow").waitFor({ state: "attached" });
  assert.equal(await page.locator("#objects [data-id].selected").count(), OBJECT_COUNT);

  const { dx, dy } = await startDrag(page);
  assert.ok(dx > 0 && dy > 0);
  assert.equal(await page.locator("#objects [data-id]").count(), OBJECT_COUNT);
  await page.mouse.up();
  await page.waitForFunction(() => !document.querySelector("#objects .raster-selection"), null, { timeout: ACTION_TIMEOUT_MS });
  assert.equal(await page.locator('#objects [data-id][style*="visibility: hidden"]').count(), 0);
  const moved = await saveDocument(page);
  assertMoved(original, moved, dx, dy);
  const movedGlow = await layerGlow(page);
  assert.ok(Math.abs(movedGlow.x - firstGlow.x - dx) < 0.1);
  assert.ok(Math.abs(movedGlow.y - firstGlow.y - dy) < 0.1);

  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press("Control+Z");
  const restored = await saveDocument(page);
  assert.deepEqual(restored, original);
  assert.equal(renderSvg(restored), renderSvg(original));

  const { pointerId } = await startDrag(page);
  await page.locator("#artboard").evaluate((svg, id) => {
    svg.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, pointerId: id }));
  }, pointerId);
  await page.mouse.up();
  await page.waitForFunction(() => !document.querySelector("#objects .raster-selection"), null, { timeout: ACTION_TIMEOUT_MS });
  assert.deepEqual(await saveDocument(page), original, "cancelled drag must not alter the project");
  assert.deepEqual(errors, [], "browser must not report errors");
});

test("interleaved selection uses separate raster runs without moving other objects", { timeout: 60_000 }, async (t) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  t.after(() => context.close());
  await context.addInitScript(() => {
    Object.defineProperty(window, "showSaveFilePicker", { value: undefined, configurable: true });
  });

  const page = await context.newPage();
  page.setDefaultTimeout(ACTION_TIMEOUT_MS);
  await page.goto(server.url, { waitUntil: "load", timeout: ACTION_TIMEOUT_MS });
  const elements = Array.from({ length: 40 }, (_, index) => {
    const selected = index < 10 || (index >= 20 && index < 30);
    return {
      id: `rect-${index}`, type: "rect", layerId: "layer",
      xMm: (selected ? 10 : 100) + (index % 10) * 3,
      yMm: 10 + Math.floor(index / 20) * 10, widthMm: 2, heightMm: 2
    };
  });
  await page.locator("#svg-file-input").setInputFiles({
    name: "interleaved.commburn.json", mimeType: "application/json",
    buffer: Buffer.from(serializeProject({ widthMm: 180, heightMm: 120, layers: [{ id: "layer" }], elements }))
  });
  await page.waitForFunction(() => document.querySelectorAll("#objects [data-id]").length === 40, null, { timeout: ACTION_TIMEOUT_MS });
  const original = await saveDocument(page);
  const [start, end] = await page.locator("#artboard").evaluate((svg) => {
    const matrix = svg.getScreenCTM();
    return [[5, 5], [50, 35]].map(([x, y]) => {
      const point = svg.createSVGPoint();
      point.x = x;
      point.y = y;
      const screen = point.matrixTransform(matrix);
      return { x: screen.x, y: screen.y };
    });
  });
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 3 });
  await page.mouse.up();
  await page.waitForFunction(() => document.querySelectorAll("#objects [data-id].selected").length === 20, null, { timeout: ACTION_TIMEOUT_MS });
  await page.locator('button[data-tool="transform"]').click();
  // rect-1 sits under the northwest size-grip hit target, so drag from rect-7 instead.
  const box = await page.locator('#objects [data-id="rect-7"]').boundingBox();
  assert.ok(box);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 12, box.y + box.height / 2 + 12);
  await page.waitForFunction(() => document.querySelectorAll("#objects .raster-selection").length === 2,
    null, { timeout: ACTION_TIMEOUT_MS });
  const state = await page.locator("#objects").evaluate((objects) => {
    const nodes = [...objects.children];
    return {
      images: nodes.filter((node) => node.classList.contains("raster-selection")).map((image) => {
        const index = nodes.indexOf(image);
        return { next: nodes[index + 1]?.dataset.id, transform: image.getAttribute("transform") };
      }),
      hidden: nodes.filter((node) => node.style.visibility === "hidden").length
    };
  });
  assert.deepEqual(state.images.map(({ next }) => next), ["rect-0", "rect-20"]);
  assert.equal(state.hidden, 20);
  const match = /^translate\(([-\d.e]+) ([-\d.e]+)\)$/.exec(state.images[0].transform);
  assert.ok(match);
  const dx = Number(match[1]), dy = Number(match[2]);
  await page.mouse.up();
  const moved = await saveDocument(page);
  for (let index = 0; index < elements.length; index += 1) {
    const selected = index < 10 || (index >= 20 && index < 30);
    const before = original.elements[index];
    const after = moved.elements[index];
    assert.ok(Math.abs(after.xMm - before.xMm - (selected ? dx : 0)) < 1e-8, `${before.id} X`);
    assert.ok(Math.abs(after.yMm - before.yMm - (selected ? dy : 0)) < 1e-8, `${before.id} Y`);
    const { xMm: ignoredX1, yMm: ignoredY1, ...beforeRest } = before;
    const { xMm: ignoredX2, yMm: ignoredY2, ...afterRest } = after;
    assert.deepEqual(afterRest, beforeRest, `${before.id} data`);
  }
});

test("failed reset permits disconnect and choosing another discovered port", { timeout: 30_000 }, async (t) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(ACTION_TIMEOUT_MS);
  let connected = true;
  let failed = true;
  let busy = true;
  let connectedPath = "COM3";
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    let response;
    if (path === "/api/connection-status") response = { connected, simulated: false, busy, resetFailed: failed && !busy, settings: null, jobStatus: { state: "running", completed: 1, total: 3 } };
    else if (path === "/api/job-status") {
      busy = false;
      response = { state: "stopped", completed: 1, total: 3, resetFailed: true, error: "Job stopped and the controller reset failed: The controller did not become idle after reset" };
    }
    else if (path === "/api/disconnect") { connected = false; failed = false; response = { connected: false }; }
    else if (path === "/api/ports") response = { ports: [{ path: "COM3" }, { path: "COM4" }], warning: null };
    else if (path === "/api/connect") {
      connectedPath = request.postDataJSON().path;
      connected = true;
      response = { connected: true, path: connectedPath, baudRate: 115200, settings: { $30: 1000, $32: 1 } };
    } else if (path === "/api/plugins") response = { plugins: [] };
    else return route.continue();
    await route.fulfill({ json: response });
  });
  await page.goto(server.url, { waitUntil: "load" });
  await page.locator("#machine-state").getByText(/reset|parada/i).waitFor();
  assert.equal(await page.locator("#disconnect-machine").isEnabled(), true);
  assert.equal(await page.locator("#serial-path").isDisabled(), true);
  assert.equal(await page.locator("#start-machine-job").isDisabled(), true);
  await page.reload({ waitUntil: "load" });
  await page.locator("#machine-state").getByText(/reset|parada/i).waitFor();
  assert.equal(await page.locator("#disconnect-machine").isEnabled(), true);
  assert.equal(await page.locator("#start-machine-job").isDisabled(), true);
  await page.locator("#disconnect-machine").click();
  await page.waitForFunction(() => !document.querySelector("#serial-path").disabled);
  await page.locator("#serial-path").fill("COM3");
  await page.locator("#refresh-ports").click();
  await page.waitForFunction(() => document.querySelectorAll("#discovered-ports option").length === 3);
  assert.deepEqual(await page.locator("#discovered-ports option").evaluateAll((nodes) => nodes.map((node) => node.value)), ["", "COM3", "COM4"]);
  await page.locator("#discovered-ports").selectOption("COM4");
  assert.equal(await page.locator("#serial-path").inputValue(), "COM4");
  await page.locator("#connect-machine").click();
  await page.waitForFunction(() => document.querySelector("#disconnect-machine").disabled === false);
  assert.equal(connectedPath, "COM4");
});

test("a running job view reopens with current progress and preserves timeline review", { timeout: 30_000 }, async (t) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(ACTION_TIMEOUT_MS);
  let connected = false;
  let state = "idle";
  let completed = 0;
  const total = 30;
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    let response;
    if (path === "/api/connection-status") response = { connected, simulated: connected, busy: state === "running" || state === "paused", resetFailed: false, settings: null, jobStatus: { state, completed, total } };
    else if (path === "/api/simulate-connect") { connected = true; response = { connected: true, simulated: true }; }
    else if (path === "/api/job") { state = "running"; response = { accepted: true, lines: total }; }
    else if (path === "/api/job-status") response = { state, completed, total, position: null, report: null };
    else if (path === "/api/job-pause") { state = "paused"; response = { paused: true }; }
    else if (path === "/api/job-resume") { state = "running"; response = { resumed: true }; }
    else if (path === "/api/plugins") response = { plugins: [] };
    else return route.continue();
    await route.fulfill({ json: response });
  });
  await page.goto(server.url, { waitUntil: "load" });
  await page.locator("#svg-file-input").setInputFiles({
    name: "job.commburn.json", mimeType: "application/json",
    buffer: Buffer.from(serializeProject({
      widthMm: 100, heightMm: 80,
      elements: [{ id: "frame", type: "rect", xMm: 10, yMm: 5, widthMm: 20, heightMm: 15 }]
    }))
  });
  await page.waitForFunction(() => document.querySelectorAll("#objects [data-id]").length === 1);
  await page.locator("#simulate-machine").click();
  await page.waitForFunction(() => !document.querySelector("#start-machine-job").disabled);
  await page.locator("#start-mode").selectOption("head");
  await page.locator('[data-anchor-point="center"]').click();
  const jobRequest = page.waitForRequest((request) => request.url().endsWith("/api/job") && request.method() === "POST");
  await page.locator("#start-machine-job").click();
  const sent = (await jobRequest).postDataJSON();
  assert.equal(sent.settings.startFrom, "objects");
  assert.equal(sent.settings.startAnchor, "center");
  assert.match(renderGrblJob(sent.document, sent.settings), /^G21\nG91\nG94\nM5\n/);
  await page.locator("#machine-preview-dialog").waitFor({ state: "visible" });
  const code = await page.locator("#machine-preview-code").textContent();
  await page.locator("#machine-preview-dialog .dialog-close").click();
  assert.match(await page.locator("#preview-machine-job").textContent(), /trabalho em andamento|running job/i);
  completed = 8;
  await page.waitForFunction(() => document.querySelector("#machine-state").textContent.includes("8/30"));
  await page.locator("#preview-machine-job").click();
  await page.locator("#machine-preview-dialog").waitFor({ state: "visible" });
  assert.equal(await page.locator("#machine-timeline-scrub").inputValue(), "8");
  assert.equal(await page.locator("#machine-preview-code").textContent(), code);
  await page.locator('#machine-simulation-job-controls [data-machine-job-control="pause"]').click();
  await page.waitForFunction(() => !document.querySelector('#machine-simulation-job-controls [data-machine-job-control="resume"]').disabled);
  await page.locator("#machine-timeline-scrub").fill("2");
  await page.locator("#machine-preview-dialog .dialog-close").click();
  await page.setViewportSize({ width: 1200, height: 800 });
  completed = 15;
  await page.waitForFunction(() => document.querySelector("#machine-state").textContent.includes("15/30"));
  await page.locator("#preview-machine-job").click();
  await page.locator("#machine-preview-dialog").waitFor({ state: "visible" });
  assert.equal(await page.locator("#machine-timeline-scrub").inputValue(), "2");
  assert.equal(await page.locator("#machine-timeline-live").isVisible(), true);
  assert.equal(await page.locator('#machine-simulation-job-controls [data-machine-job-control="resume"]').isEnabled(), true);
  await page.locator("#machine-timeline-live").click();
  assert.equal(await page.locator("#machine-timeline-scrub").inputValue(), "15");
});

test("the simulated controller keeps a paused job available after closing its view", { timeout: 30_000 }, async (t) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(ACTION_TIMEOUT_MS);
  await page.goto(server.url, { waitUntil: "load" });
  await page.locator("#svg-file-input").setInputFiles({
    name: "simulated.commburn.json", mimeType: "application/json",
    buffer: Buffer.from(serializeProject({
      widthMm: 100, heightMm: 80,
      elements: [{ id: "frame", type: "rect", xMm: 10, yMm: 5, widthMm: 20, heightMm: 15 }]
    }))
  });
  await page.waitForFunction(() => document.querySelectorAll("#objects [data-id]").length === 1);
  await page.locator("#simulate-machine").click();
  await page.waitForFunction(() => !document.querySelector("#start-machine-job").disabled);
  await page.locator("#start-machine-job").click();
  await page.locator("#machine-preview-dialog").waitFor({ state: "visible" });
  await page.locator('#machine-simulation-job-controls [data-machine-job-control="pause"]').click();
  await page.waitForFunction(() => !document.querySelector('#machine-simulation-job-controls [data-machine-job-control="resume"]').disabled);
  await page.locator("#machine-preview-dialog .dialog-close").click();
  await page.locator("#add-document-tab").click();
  assert.equal(await page.locator(".document-tab-select").count(), 2);
  assert.equal(await page.locator("#objects [data-id]").count(), 0);
  await page.locator(".document-tab-select").first().click();
  assert.equal(await page.locator("#objects [data-id]").count(), 1);
  await page.locator("#preview-machine-job").click();
  await page.locator("#machine-preview-dialog").waitFor({ state: "visible" });
  assert.equal(await page.locator('#machine-simulation-job-controls [data-machine-job-control="resume"]').isEnabled(), true);
  await page.locator('#machine-simulation-job-controls [data-machine-job-control="stop"]').click();
  await page.waitForFunction(() => !document.querySelector("#disconnect-machine").disabled);
  await page.locator("#machine-preview-dialog .dialog-close").click();
  await page.locator("#disconnect-machine").click();
  await page.waitForFunction(() => !document.querySelector("#simulate-machine").disabled);
});

test("manual jog follows the work origin and sends the selected metric step", { timeout: 30_000 }, async (t) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(ACTION_TIMEOUT_MS);
  const settings = { "$30": 1000, "$32": 0, "$110": 600, "$111": 700, "$130": 300, "$131": 200 };
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/connection-status") {
      await route.fulfill({ json: { connected: true, simulated: false, busy: false, jogging: false, resetFailed: false, settings, jobStatus: { state: "idle", completed: 0, total: 0 } } });
    } else if (path === "/api/settings") {
      await route.fulfill({ json: { settings, settingsError: null } });
    } else if (path === "/api/jog") {
      await route.fulfill({ json: { completed: true } });
    } else if (path === "/api/plugins") {
      await route.fulfill({ json: { plugins: [] } });
    } else {
      await route.continue();
    }
  });
  await page.goto(server.url, { waitUntil: "load" });
  assert.equal(await page.locator("#machine-jog-coordinates").isVisible(), true);
  await page.locator("#machine-jog-panel").waitFor({ state: "visible" });
  assert.equal(await page.locator('[data-jog-axis="Z"]').first().isVisible(), false);
  const jogButton = page.locator('[data-jog-screen-direction="right"]');
  assert.equal((await jogButton.textContent()).trim(), "→X+");
  assert.equal(await jogButton.isDisabled(), true);
  await page.locator("#safety-confirmed").check();
  assert.equal(await jogButton.isEnabled(), true);
  assert.match(await jogButton.evaluate((button) => getComputedStyle(button).backgroundImage), /linear-gradient/);
  await page.locator("#machine-jog-step").selectOption("10");
  await page.locator("#machine-jog-feed").fill("500");
  const jogRequest = page.waitForRequest((request) => request.url().endsWith("/api/jog"));
  await jogButton.click();
  assert.deepEqual((await jogRequest).postDataJSON(), {
    axis: "X", distanceMm: 10, feedMmPerMinute: 500, safetyConfirmed: true
  });
  const upButton = page.locator('[data-jog-screen-direction="up"]');
  assert.equal((await upButton.textContent()).trim(), "↑Y−");
  await page.locator('#machine-jog-coordinates [data-origin-corner="bottom-left"]').click();
  assert.equal((await upButton.textContent()).trim(), "↑Y+");
  const upJogRequest = page.waitForRequest((request) => request.url().endsWith("/api/jog"));
  await upButton.click();
  assert.deepEqual((await upJogRequest).postDataJSON(), {
    axis: "Y", distanceMm: 10, feedMmPerMinute: 500, safetyConfirmed: true
  });
  await page.locator('#machine-jog-coordinates [data-origin-corner="top-right"]').click();
  assert.equal((await jogButton.textContent()).trim(), "→X−");
  const rightJogRequest = page.waitForRequest((request) => request.url().endsWith("/api/jog"));
  await jogButton.click();
  assert.deepEqual((await rightJogRequest).postDataJSON(), {
    axis: "X", distanceMm: -10, feedMmPerMinute: 500, safetyConfirmed: true
  });
});

test("manual jog explains when controller settings provide no supported axes", { timeout: 30_000 }, async (t) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(ACTION_TIMEOUT_MS);
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/connection-status") {
      await route.fulfill({ json: { connected: true, simulated: false, busy: false, jogging: false, resetFailed: false, settings: { "$30": 1000 }, jobStatus: { state: "idle", completed: 0, total: 0 } } });
    } else if (path === "/api/settings") {
      await route.fulfill({ json: { settings: { "$30": 1000 }, settingsError: null } });
    } else if (path === "/api/plugins") {
      await route.fulfill({ json: { plugins: [] } });
    } else {
      await route.continue();
    }
  });
  await page.goto(server.url, { waitUntil: "load" });
  await page.locator("#machine-jog-panel").waitFor({ state: "visible" });
  assert.equal(await page.locator("#machine-jog-axes-unavailable").isVisible(), true);
  assert.match(await page.locator("#machine-jog-axes-unavailable").textContent(), /\$130.*\$110/);
  assert.equal(await page.locator("#machine-jog-layout").isVisible(), false);
});

test("grid and rulers stay visible and become more precise as the stage zooms", { timeout: 30_000 }, async (t) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(ACTION_TIMEOUT_MS);
  await page.goto(server.url, { waitUntil: "load" });

  const snap = page.locator("#snap-toggle");
  const initialSnapColor = await snap.evaluate((button) => getComputedStyle(button).backgroundColor);
  await snap.click();
  assert.equal(await snap.getAttribute("aria-pressed"), "true");
  await page.waitForFunction(() => getComputedStyle(document.querySelector("#snap-toggle")).backgroundColor !== "rgb(255, 255, 255)");
  assert.notEqual(await snap.evaluate((button) => getComputedStyle(button).backgroundColor), initialSnapColor);

  const grid = page.locator("#editor-grid");
  await page.locator("#grid-toggle").click();
  const initialStepMm = Number(await grid.getAttribute("data-step-mm"));
  const initialRulerMarks = await page.locator("#ruler-x .ruler-mark").count();
  assert.ok(await grid.locator("line").count() > 0);
  const assertGridRulerAlignment = async () => {
    const metrics = await page.evaluate(() => ({
      gridStep: Number(document.querySelector("#editor-grid").dataset.stepMm),
      rulerMajor: Number(document.querySelector("#ruler-x").dataset.majorIntervalMm),
      rulerMinor: Number(document.querySelector("#ruler-x").dataset.minorIntervalMm),
      checkerPatternWidth: Number(document.querySelector("#artboard-checkerboard-pattern").getAttribute("width")),
      checkerSquareWidth: Number(document.querySelector('[data-checkerboard-square="same"]').getAttribute("width")),
      linePositions: [...document.querySelectorAll("#editor-grid line")]
        .filter((line) => line.getAttribute("y1") === "0")
        .map((line) => new DOMPoint(Number(line.getAttribute("x1")), 0)
          .matrixTransform(document.querySelector("#artboard").getScreenCTM()).x),
      // The tick line is painted at each mark's left edge; major marks also contain a label whose width must not shift it.
      rulerTickPositions: [...document.querySelectorAll("#ruler-x .ruler-mark")]
        .map((mark) => mark.getBoundingClientRect().left),
      gridLinePositionsY: [...document.querySelectorAll("#editor-grid line")]
        .filter((line) => line.getAttribute("x1") === "0")
        .map((line) => new DOMPoint(0, Number(line.getAttribute("y1")))
          .matrixTransform(document.querySelector("#artboard").getScreenCTM()).y),
      rulerTickPositionsY: [...document.querySelectorAll("#ruler-y .ruler-mark")]
        .map((mark) => mark.getBoundingClientRect().top)
    }));
    assert.equal(metrics.gridStep, metrics.rulerMinor, "each grid line matches a ruler tick");
    assert.equal(metrics.rulerMajor / metrics.gridStep, Math.round(metrics.rulerMajor / metrics.gridStep));
    assert.equal(metrics.checkerPatternWidth, metrics.gridStep * 2);
    assert.equal(metrics.checkerSquareWidth, metrics.gridStep);
    for (const linePosition of metrics.linePositions) {
      assert.ok(metrics.rulerTickPositions.some((tickPosition) => Math.abs(tickPosition - linePosition) < 0.1),
        `grid line at ${linePosition}px aligns with a ruler tick`);
    }
    for (const linePosition of metrics.gridLinePositionsY) {
      assert.ok(metrics.rulerTickPositionsY.some((tickPosition) => Math.abs(tickPosition - linePosition) < 0.1),
        `grid line at ${linePosition}px aligns with a vertical ruler tick`);
    }
  };
  await assertGridRulerAlignment();

  for (let index = 0; index < 6; index += 1) await page.locator("#zoom-in").click();
  await page.waitForFunction(() => Number(document.querySelector("#editor-grid")?.dataset.stepMm) < 10);
  assert.ok(Number(await grid.getAttribute("data-step-mm")) < initialStepMm);
  assert.ok(await page.locator("#ruler-x .ruler-mark").count() > initialRulerMarks);
  assert.ok(await page.locator("#ruler-x .ruler-mark.is-major").count() > 5);
  await assertGridRulerAlignment();
});

test("checkerboard background stays metric-aligned and can be toggled independently of its color", { timeout: 30_000 }, async (t) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(ACTION_TIMEOUT_MS);
  await page.goto(server.url, { waitUntil: "load" });

  const colorInput = page.locator("#stage-background");
  await colorInput.evaluate((input) => {
    input.value = "#123456";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await page.locator("#checkerboard-toggle").click();
  assert.equal(await page.locator("#checkerboard-toggle").getAttribute("aria-pressed"), "true");
  assert.equal(await page.locator("#artboard").getAttribute("data-background-mode"), "checkerboard");
  assert.equal(await page.locator("#artboard-checkerboard").evaluate((node) => getComputedStyle(node).visibility), "visible");
  assert.equal(await page.locator("#artboard").evaluate((node) => getComputedStyle(node).getPropertyValue("--artboard-bg").trim()), "#123456");
  assert.equal(await page.locator("#artboard-checkerboard-pattern rect").count(), 2);
  assert.deepEqual(await page.locator("#artboard-checkerboard-pattern rect").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("fill"))), [
    "#d0d0d0",
    "#d0d0d0"
  ]);

  await page.locator("#grid-toggle").click();
  for (let index = 0; index < 5; index += 1) await page.locator("#zoom-in").click();
  const aligned = await page.evaluate(() => {
    const step = Number(document.querySelector("#editor-grid").dataset.stepMm);
    const pattern = document.querySelector("#artboard-checkerboard-pattern");
    return {
      step,
      width: Number(pattern.getAttribute("width")),
      height: Number(pattern.getAttribute("height")),
      square: Number(pattern.querySelector('[data-checkerboard-square="same"]').getAttribute("width")),
      gridLines: [...document.querySelectorAll("#editor-grid line")].map((line) => ({
        x: Number(line.getAttribute("x1")),
        y: Number(line.getAttribute("y1"))
      }))
    };
  });
  assert.ok(aligned.gridLines.length > 0);
  assert.ok(aligned.gridLines.every(({ x, y }) => {
    const position = x === 0 ? y : x;
    return Math.abs(position / aligned.step - Math.round(position / aligned.step)) < 1e-8;
  }));
  assert.equal(aligned.width, aligned.step * 2);
  assert.equal(aligned.height, aligned.step * 2);
  assert.equal(aligned.square, aligned.step);

  assert.equal(await page.evaluate(() => localStorage.getItem("commburn.stageBackgroundMode")), "checkerboard");
  await page.reload({ waitUntil: "load" });
  await page.waitForFunction(() => document.querySelector("#checkerboard-toggle")?.getAttribute("aria-pressed") === "true");
  assert.equal(await page.locator("#checkerboard-toggle").getAttribute("aria-pressed"), "true");
  assert.equal(await page.locator("#stage-background").inputValue(), "#123456");
  await page.locator("#checkerboard-toggle").click();
  assert.equal(await page.locator("#artboard-checkerboard").evaluate((node) => getComputedStyle(node).visibility), "hidden");
});

test("job markers and selection grips keep their screen size while zooming", { timeout: 30_000 }, async (t) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(ACTION_TIMEOUT_MS);
  await page.goto(server.url, { waitUntil: "load" });
  await page.locator("#svg-file-input").setInputFiles({
    name: "marker-size.commburn.json", mimeType: "application/json",
    buffer: Buffer.from(serializeProject({
      widthMm: 100, heightMm: 80,
      elements: [{ id: "frame", type: "rect", xMm: 10, yMm: 5, widthMm: 20, heightMm: 15 }]
    }))
  });
  const startMarker = page.locator('#job-markers circle[fill="#1f9d55"]');
  const endMarker = page.locator('#job-markers rect[fill="#d64545"]');
  const originMarker = page.locator('#job-markers circle[stroke="#8a5a00"]');
  await startMarker.waitFor({ state: "attached" });
  await endMarker.waitFor({ state: "attached" });
  await originMarker.waitFor({ state: "attached" });
  await page.locator('#objects [data-id="frame"]').click();
  await page.locator('#action-toolbar [data-tool="transform"]').click();
  const grip = page.locator('#size-handles .size-grip-hit[data-size-handle="se"]');
  await grip.waitFor({ state: "attached" });
  const markerBefore = await startMarker.boundingBox();
  const endBefore = await endMarker.boundingBox();
  const originBefore = await originMarker.boundingBox();
  const gripBefore = await grip.boundingBox();
  assert.ok(markerBefore && endBefore && originBefore && gripBefore);

  for (let index = 0; index < 4; index += 1) await page.locator("#zoom-in").click();
  const markerAfter = await startMarker.boundingBox();
  const endAfter = await endMarker.boundingBox();
  const originAfter = await originMarker.boundingBox();
  const gripAfter = await grip.boundingBox();
  assert.ok(markerAfter && endAfter && originAfter && gripAfter);
  assert.ok(Math.abs(markerAfter.width - markerBefore.width) < 0.1, "start marker diameter stays fixed on screen");
  assert.ok(Math.abs(endAfter.width - endBefore.width) < 0.1, "end marker stays fixed on screen");
  assert.ok(Math.abs(originAfter.width - originBefore.width) < 0.1, "origin marker stays fixed on screen");
  assert.ok(Math.abs(gripAfter.width - gripBefore.width) < 0.1, "selection grip stays fixed on screen");
});

test("vectorizing a transformed image can reset rotation and skew while preserving its translated position", { timeout: 30_000 }, async (t) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  t.after(() => context.close());
  const page = await context.newPage();
  await page.addInitScript(() => Object.defineProperty(window, "showSaveFilePicker", { value: undefined, configurable: true }));
  page.setDefaultTimeout(ACTION_TIMEOUT_MS);
  await page.goto(server.url, { waitUntil: "load" });
  const imageDataUri = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 32;
    canvas.height = 24;
    const context = canvas.getContext("2d");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "#111";
    context.fillRect(4, 3, 24, 18);
    return canvas.toDataURL("image/png");
  });
  const image = {
    id: "translated-image", type: "image", xMm: 27, yMm: 19, widthMm: 30, heightMm: 20,
    rotationDeg: 14, skewXDeg: 5, skewYDeg: -3, layerId: "photo", imageDataUri
  };
  await page.locator("#svg-file-input").setInputFiles({
    name: "translated-image.commburn.json", mimeType: "application/json",
    buffer: Buffer.from(serializeProject({
      widthMm: 100, heightMm: 80, layers: [{ id: "photo", name: "Photo" }], elements: [image]
    }))
  });
  const imageNode = page.locator('#objects [data-id="translated-image"]');
  await imageNode.waitFor();
  await imageNode.click();

  const cancelledPrompt = page.waitForEvent("dialog");
  const firstClick = page.locator("#open-image-vectorizer").click();
  const firstDialog = await cancelledPrompt;
  assert.match(firstDialog.message(), /position and dimensions in millimetres will be preserved/i);
  await firstDialog.dismiss();
  await firstClick;
  assert.equal(await page.locator("#image-vector-dialog").isVisible(), false);

  const acceptedPrompt = page.waitForEvent("dialog");
  const secondClick = page.locator("#open-image-vectorizer").click();
  const secondDialog = await acceptedPrompt;
  await secondDialog.accept();
  await secondClick;
  await page.locator("#image-vector-dialog").waitFor({ state: "visible" });
  await page.waitForFunction(() => !document.querySelector("#apply-image-vector")?.disabled);
  await page.locator("#apply-image-vector").click();
  await page.waitForFunction(() => document.querySelectorAll('#objects [data-id^="vector-"]').length > 0);

  const vectors = await saveDocument(page);
  const tracedPaths = vectors.elements.filter((element) => element.type === "path");
  assert.ok(tracedPaths.length > 0);
  assert.equal(Math.min(...tracedPaths.map((element) => element.xMm)), image.xMm);
  assert.equal(Math.min(...tracedPaths.map((element) => element.yMm)), image.yMm);
  assert.ok(tracedPaths.every((element) => element.xMm + element.widthMm <= image.xMm + image.widthMm + 1e-6));
  assert.ok(tracedPaths.every((element) => element.yMm + element.heightMm <= image.yMm + image.heightMm + 1e-6));
  assert.ok(tracedPaths.every((element) => element.rotationDeg === 0 && element.skewXDeg === 0 && element.skewYDeg === 0));
});

test("a running job without its original plan is not replaced with the current document preview", { timeout: 30_000 }, async (t) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(ACTION_TIMEOUT_MS);
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/connection-status") {
      return route.fulfill({ json: { connected: true, simulated: false, busy: true, resetFailed: false, settings: null, jobStatus: { state: "running", completed: 3, total: 30 } } });
    }
    if (path === "/api/job-status") return route.fulfill({ json: { state: "running", completed: 3, total: 30, position: null, report: null } });
    return route.continue();
  });
  await page.goto(server.url, { waitUntil: "load" });
  await page.waitForFunction(() => document.querySelector("#machine-state").textContent.includes("3/30"));
  assert.equal(await page.locator("#preview-machine-job").isDisabled(), true);
  await page.locator('[data-action="preview-machine"]').evaluate((button) => button.click());
  await page.waitForFunction(() => /não está disponível|unavailable/i.test(document.querySelector("#notice-log-text").value));
  assert.equal(await page.locator("#machine-preview-dialog").isVisible(), false);
});

test("restoring text proportion keeps edited text, size and position", { timeout: 30_000 }, async (t) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  t.after(() => context.close());
  const page = await context.newPage();
  await page.addInitScript(() => Object.defineProperty(window, "showSaveFilePicker", { value: undefined, configurable: true }));
  page.setDefaultTimeout(ACTION_TIMEOUT_MS);
  await page.goto(server.url, { waitUntil: "load" });
  const label = { id: "label", type: "text", xMm: 10, yMm: 20, text: "Antes", fontSizeMm: 8, stretchX: 3, layerId: "text" };
  await page.locator("#svg-file-input").setInputFiles({
    name: "text-proportion.commburn.json", mimeType: "application/json",
    buffer: Buffer.from(serializeProject({
      widthMm: 100, heightMm: 80, layers: [{ id: "text", name: "Text" }], elements: [label]
    }))
  });
  // Stroke-only objects are selected by their outline, so click the first point of the outline path.
  const outlinePoint = await page.locator('#objects [data-id="label"]').evaluate((element) => {
    const local = element.getPointAtLength(0);
    const matrix = element.getScreenCTM();
    return { x: matrix.a * local.x + matrix.c * local.y + matrix.e, y: matrix.b * local.x + matrix.d * local.y + matrix.f };
  });
  await page.mouse.click(outlinePoint.x, outlinePoint.y);
  const restore = page.locator("#restore-ratio");
  await restore.waitFor({ state: "visible" });

  await page.locator("#object-text").fill("Depois");
  await restore.click();
  await page.waitForFunction(() => document.querySelector("#object-text")?.value === "Depois");

  const saved = await saveDocument(page);
  const element = saved.elements.find((item) => item.id === "label");
  assert.equal(element.text, "Depois");
  assert.equal(element.stretchX, 1);
  assert.equal(element.fontSizeMm, 8);
  assert.equal(element.xMm, 10);
  assert.equal(element.yMm, 20);
});

test("stage outlines keep a fixed screen width after stretching text and imported paths", { timeout: 30_000 }, async (t) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(ACTION_TIMEOUT_MS);
  await page.goto(server.url, { waitUntil: "load" });
  await page.locator("#svg-file-input").setInputFiles({
    name: "outline.commburn.json", mimeType: "application/json",
    buffer: Buffer.from(serializeProject({
      widthMm: 100, heightMm: 80, layers: [{ id: "text", name: "Text" }],
      elements: [
        { id: "label", type: "text", xMm: 10, yMm: 20, text: "Caminho", fontSizeMm: 8, stretchX: 3, layerId: "text" },
        { id: "path", type: "path", xMm: 10, yMm: 40, widthMm: 30, heightMm: 15, pathData: "M0 0 L30 0 L30 15 Z", strokeWidthMm: 0.5, strokeColorMode: "layer", fillColorMode: "none", layerId: "text" }
      ]
    }))
  });
  for (const id of ["label", "path"]) {
    const node = page.locator(`#objects [data-id="${id}"]`);
    await node.waitFor();
    // Stroked text is drawn as an outline path on stage, so vector-effect keeps every stroke at 1 px.
    assert.equal(await node.evaluate((element) => element.tagName), "path", id);
    assert.equal(await node.getAttribute("vector-effect"), "non-scaling-stroke", id);
    assert.equal(await node.getAttribute("stroke-width"), "1", id);
  }
});

test("desktop transform combines move, resize and rotate", { timeout: 30_000 }, async (t) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(ACTION_TIMEOUT_MS);
  await page.goto(server.url, { waitUntil: "load" });
  const activeTool = () => page.locator("#action-toolbar").getAttribute("data-active-tool");
  await page.locator('#action-toolbar [data-tool="transform"]').waitFor();
  assert.equal(await page.locator('#action-toolbar [data-tool="transform"]').isVisible(), true);
  assert.equal(await page.locator("#artboard").evaluate((artboard) => getComputedStyle(artboard).overflow), "visible");
  for (const id of ["move", "size", "rotate"]) {
    assert.equal(await page.locator(`#action-toolbar [data-tool="${id}"]`).isVisible(), false, `${id} is combined on desktop`);
  }
  await page.locator('#action-toolbar [data-tool="transform"]').click();
  assert.equal(await activeTool(), "transform");
  await page.locator("#svg-file-input").setInputFiles({
    name: "transform.commburn.json", mimeType: "application/json",
    buffer: Buffer.from(serializeProject({
      widthMm: 100,
      heightMm: 80,
      layers: [{ id: "layer" }],
      elements: [{ id: "box", type: "rect", xMm: 20, yMm: 20, widthMm: 30, heightMm: 20, layerId: "layer" }]
    }))
  });
  const object = page.locator('#objects [data-id="box"]');
  await object.waitFor();
  await object.click();
  const initialObjectBox = await object.boundingBox();
  assert.ok(initialObjectBox);
  const initialMovePoint = { x: initialObjectBox.x + initialObjectBox.width / 2, y: initialObjectBox.y + initialObjectBox.height / 2 };
  await page.mouse.move(initialMovePoint.x, initialMovePoint.y);
  await page.mouse.down();
  await page.mouse.move(initialMovePoint.x + 24, initialMovePoint.y + 12, { steps: 3 });
  await page.mouse.up();
  await page.waitForFunction(() => /translate\(/.test(document.querySelector('#objects [data-id="box"]')?.getAttribute("transform") ?? ""));
  assert.equal(await page.locator("#size-handles .size-grip-hit[data-size-handle]").count(), 8);
  const moveGeometry = await page.evaluate(() => {
    const rect = (node) => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return { x, y, width, height };
    };
    return {
      object: rect(document.querySelector('#objects [data-id="box"]')),
      frame: rect(document.querySelector("#size-handles .size-box"))
    };
  });
  for (const axis of ["x", "y", "width", "height"]) {
    assert.ok(Math.abs(moveGeometry.object[axis] - moveGeometry.frame[axis]) < 2, `moved object ${axis} stays aligned`);
  }
  const rotationHandle = page.locator("#size-handles .rotate-hit[data-rotate-handle]");
  assert.equal(await rotationHandle.count(), 1);
  const handleBox = await rotationHandle.boundingBox();
  const objectBox = await object.boundingBox();
  assert.ok(handleBox && objectBox);
  const start = { x: handleBox.x + handleBox.width / 2, y: handleBox.y + handleBox.height / 2 };
  const center = { x: objectBox.x + objectBox.width / 2, y: objectBox.y + objectBox.height / 2 };
  const radius = Math.hypot(start.x - center.x, start.y - center.y);
  const angle = Math.atan2(start.y - center.y, start.x - center.x) + Math.PI / 4;
  const initialFrameTransform = await page.locator("#size-handles").getAttribute("transform");
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(center.x + radius * Math.cos(angle), center.y + radius * Math.sin(angle), { steps: 3 });
  const rotatingFrameTransform = await page.locator("#size-handles").getAttribute("transform");
  assert.notEqual(rotatingFrameTransform, initialFrameTransform);
  await page.waitForFunction(() => {
    const objectBox = document.querySelector('#objects [data-id="box"]')?.getBoundingClientRect();
    const frameBox = document.querySelector("#size-handles .size-box")?.getBoundingClientRect();
    return objectBox && frameBox && ["x", "y", "width", "height"].every((axis) => Math.abs(objectBox[axis] - frameBox[axis]) < 2);
  });
  const rotationGeometry = await page.evaluate(() => {
    const objectNode = document.querySelector('#objects [data-id="box"]');
    const frameNode = document.querySelector("#size-handles .size-box");
    const rectangle = (node) => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return { x, y, width, height };
    };
    return { object: rectangle(objectNode), frame: rectangle(frameNode) };
  });
  const objectDuringRotation = rotationGeometry.object;
  const frameDuringRotation = rotationGeometry.frame;
  assert.ok(objectDuringRotation && frameDuringRotation);
  for (const axis of ["x", "y", "width", "height"]) {
    assert.ok(Math.abs(objectDuringRotation[axis] - frameDuringRotation[axis]) < 2,
      `rotation frame ${axis} stays aligned: ${objectDuringRotation[axis]} vs ${frameDuringRotation[axis]} ${JSON.stringify(rotationGeometry)}`);
  }
  await page.mouse.up();
  await page.waitForFunction(() => /rotate\(/.test(document.querySelector('#objects [data-id="box"]')?.getAttribute("transform") ?? ""));
  assert.match(await page.locator("#size-handles").getAttribute("transform"), /rotate\(/);

  const corner = page.locator('#size-handles .size-grip-hit[data-size-handle="se"]');
  const beforeResize = await corner.boundingBox();
  const rotatedObject = await object.boundingBox();
  assert.ok(beforeResize && rotatedObject);
  const resizeStart = { x: beforeResize.x + beforeResize.width / 2, y: beforeResize.y + beforeResize.height / 2 };
  const resizeDelta = await page.locator("#artboard").evaluate((svg) => {
    const scale = svg.getScreenCTM().a;
    return { x: 0, y: Math.sqrt(2) * 10 * scale };
  });
  await page.mouse.move(resizeStart.x, resizeStart.y);
  await page.keyboard.down("Shift");
  await page.mouse.down();
  await page.mouse.move(resizeStart.x + resizeDelta.x, resizeStart.y + resizeDelta.y, { steps: 3 });
  await page.waitForFunction(() => {
    const objectBox = document.querySelector('#objects [data-id="box"]')?.getBoundingClientRect();
    const frameBox = document.querySelector("#size-handles .size-box")?.getBoundingClientRect();
    return objectBox && frameBox && ["x", "y", "width", "height"].every((axis) => Math.abs(objectBox[axis] - frameBox[axis]) < 2);
  });
  const previewGeometry = await page.evaluate(() => {
    const rectangle = (node) => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return { x, y, width, height };
    };
    return {
      object: rectangle(document.querySelector('#objects [data-id="box"]')),
      frame: rectangle(document.querySelector("#size-handles .size-box"))
    };
  });
  for (const axis of ["x", "y", "width", "height"]) {
    assert.ok(Math.abs(previewGeometry.object[axis] - previewGeometry.frame[axis]) < 2, `resizing preview ${axis} stays aligned`);
  }
  await page.mouse.up();
  await page.keyboard.up("Shift");
  assert.ok(Math.abs(Number(await object.getAttribute("width")) - 40) < 0.01);
  assert.ok(Math.abs(Number(await object.getAttribute("height")) - 30) < 0.01);
  const resizedGeometry = await page.evaluate(() => {
    const rectangle = (node) => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return { x, y, width, height };
    };
    return {
      object: rectangle(document.querySelector('#objects [data-id="box"]')),
      frame: rectangle(document.querySelector("#size-handles .size-box"))
    };
  });
  for (const axis of ["x", "y", "width", "height"]) {
    assert.ok(Math.abs(resizedGeometry.object[axis] - resizedGeometry.frame[axis]) < 2, `resized frame ${axis} stays aligned`);
  }

  const beforeMove = await object.boundingBox();
  assert.ok(beforeMove);
  const moveStart = { x: beforeMove.x + beforeMove.width / 2, y: beforeMove.y + beforeMove.height / 2 };
  await page.mouse.move(moveStart.x, moveStart.y);
  await page.mouse.down();
  await page.mouse.move(moveStart.x + 24, moveStart.y + 12, { steps: 3 });
  await page.waitForFunction(() => {
    const objectBox = document.querySelector('#objects [data-id="box"]')?.getBoundingClientRect();
    const frameBox = document.querySelector("#size-handles .size-box")?.getBoundingClientRect();
    return objectBox && frameBox && ["x", "y", "width", "height"].every((axis) => Math.abs(objectBox[axis] - frameBox[axis]) < 2);
  });
  await page.mouse.up();
  const movedGeometry = await page.evaluate(() => {
    const rectangle = (node) => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return { x, y, width, height };
    };
    return {
      object: rectangle(document.querySelector('#objects [data-id="box"]')),
      frame: rectangle(document.querySelector("#size-handles .size-box"))
    };
  });
  for (const axis of ["x", "y", "width", "height"]) {
    assert.ok(Math.abs(movedGeometry.object[axis] - movedGeometry.frame[axis]) < 2, `moved frame ${axis} stays aligned`);
  }

  await page.locator("#svg-file-input").setInputFiles({
    name: "transform-outside-board.commburn.json", mimeType: "application/json",
    buffer: Buffer.from(serializeProject({
      widthMm: 100,
      heightMm: 80,
      layers: [{ id: "layer" }],
      elements: [{ id: "outside", type: "rect", xMm: 90, yMm: 20, widthMm: 30, heightMm: 20, layerId: "layer" }]
    }))
  });
  const outsideObject = page.locator('#objects [data-id="outside"]');
  await outsideObject.waitFor();
  await page.waitForFunction(() => document.querySelector("#job-markers")?.children.length > 0);
  const outsideGeometry = await page.evaluate(() => {
    const artboardNode = document.querySelector("#artboard");
    const artboard = artboardNode.getBoundingClientRect();
    const object = document.querySelector('#objects [data-id="outside"]').getBoundingClientRect();
    const objects = document.querySelector("#objects");
    const markers = document.querySelector("#job-markers");
    const clipRect = document.querySelector("#artboard-object-clip rect");
    const point = artboardNode.createSVGPoint();
    point.x = 105;
    point.y = 30;
    const screenPoint = point.matrixTransform(artboardNode.getScreenCTM());
    const outsideTarget = document.elementFromPoint(screenPoint.x, screenPoint.y);
    return {
      artboardRight: artboard.right,
      objectRight: object.right,
      objectsClipPath: objects.getAttribute("clip-path"),
      markersClipPath: markers.getAttribute("clip-path"),
      clipWidth: Number(clipRect?.getAttribute("width")),
      clipHeight: Number(clipRect?.getAttribute("height")),
      outsideHitId: outsideTarget?.closest("[data-id]")?.getAttribute("data-id") ?? null
    };
  });
  assert.ok(outsideGeometry.objectRight > outsideGeometry.artboardRight);
  assert.equal(outsideGeometry.objectsClipPath, "url(#artboard-object-clip)");
  assert.equal(outsideGeometry.markersClipPath, null, "job markers remain unclipped");
  assert.equal(outsideGeometry.clipWidth, 100);
  assert.equal(outsideGeometry.clipHeight, 80);
  assert.notEqual(outsideGeometry.outsideHitId, "outside", "out-of-bounds vector geometry cannot be hit outside the artboard");
});

test("transform refreshes moved geometry before resizing", { timeout: 30_000 }, async (t) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(ACTION_TIMEOUT_MS);
  await page.goto(server.url, { waitUntil: "load" });
  await page.locator('#action-toolbar [data-tool="transform"]').click();
  await page.locator("#svg-file-input").setInputFiles({
    name: "transform-move-resize.commburn.json", mimeType: "application/json",
    buffer: Buffer.from(serializeProject({
      widthMm: 100,
      heightMm: 80,
      layers: [{ id: "layer" }],
      elements: [{ id: "box", type: "rect", xMm: 20, yMm: 20, widthMm: 30, heightMm: 20, layerId: "layer" }]
    }))
  });
  const object = page.locator('#objects [data-id="box"]');
  await object.waitFor();
  await object.click();

  const initialBox = await object.boundingBox();
  assert.ok(initialBox);
  const moveStart = { x: initialBox.x + initialBox.width / 2, y: initialBox.y + initialBox.height / 2 };
  await page.mouse.move(moveStart.x, moveStart.y);
  await page.mouse.down();
  await page.mouse.move(moveStart.x + 24, moveStart.y + 12, { steps: 3 });
  await page.mouse.up();
  await page.waitForFunction(() => /translate\(/.test(document.querySelector('#objects [data-id="box"]')?.getAttribute("transform") ?? ""));

  const handleBox = await page.locator('#size-handles .size-grip-hit[data-size-handle="se"]').boundingBox();
  const scale = await page.locator("#artboard").evaluate((artboard) => artboard.getScreenCTM().a);
  assert.ok(handleBox && scale > 0);
  const resizeStart = { x: handleBox.x + handleBox.width / 2, y: handleBox.y + handleBox.height / 2 };
  await page.mouse.move(resizeStart.x, resizeStart.y);
  await page.mouse.down();
  await page.mouse.move(resizeStart.x + 8 * scale, resizeStart.y + 5 * scale, { steps: 3 });
  await page.waitForFunction(() => {
    const objectBox = document.querySelector('#objects [data-id="box"]')?.getBoundingClientRect();
    const frameBox = document.querySelector("#size-handles .size-box")?.getBoundingClientRect();
    return objectBox && frameBox && ["x", "y", "width", "height"]
      .every((axis) => Math.abs(objectBox[axis] - frameBox[axis]) < 2);
  });
  await page.mouse.up();

  assert.ok(Number(await object.getAttribute("width")) > 30);
  assert.ok(Number(await object.getAttribute("height")) > 20);
});
