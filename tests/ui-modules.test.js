import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { declarationsFor, elementsById, fakeDomFromHtml, parseCssRules, parseElements } from "./helpers/structure.js";
import { translateDom } from "../src/ui/dom-i18n.js";
import { SHORTCUTS } from "../src/ui/shortcuts.js";
import { DocumentHistory } from "../src/ui/history.js";
import { TOOLS } from "../src/ui/toolbar.js";
import { loadDesktopPlugins } from "../src/ui/plugins.js";
import { LayersPanel } from "../src/ui/layers-panel.js";
import { getInspectorSections } from "../src/ui/inspector-state.js";
import { createI18n } from "../src/core/i18n.js";
import { createDocument, planGrblJob, renderSvg } from "../src/core/document.js";
import {
  clearNumberFieldError,
  numberFieldErrorMessage,
  showNumberFieldError,
  validateNumberField
} from "../src/ui/field-validation.js";
import enCatalog from "../src/locales/en.js";
import ptBrCatalog from "../src/locales/pt-BR.js";
import {
  createPresentationDocument,
  createPresentationSimulationDocument,
  PRESENTATION_STEPS
} from "../src/ui/presentation.js";

test("each editor tool has one documented and keyboard-accessible shortcut", () => {
  assert.equal(TOOLS.some(({ id }) => id === "multi-select"), false);
  for (const tool of TOOLS) {
    assert.ok(SHORTCUTS.some((shortcut) => shortcut.keys === tool.key), `${tool.label} must be listed in shortcuts`);
    assert.ok(tool.descriptionKey && tool.labelKey, `${tool.label} must provide translation keys`);
  }
  assert.equal(new Set(TOOLS.map((tool) => tool.key)).size, TOOLS.length);
});

test("copy and paste shortcuts are documented for cross-layer object transfer", () => {
  assert.ok(SHORTCUTS.some(({ keys }) => keys === "Ctrl+C"));
  assert.ok(SHORTCUTS.some(({ keys }) => keys === "Ctrl+V"));
});

test("Ctrl+A selects all stage objects and blocks the browser's page-wide selection", async () => {
  const listeners = [];
  globalThis.document = { addEventListener: (type, fn) => listeners.push(fn), removeEventListener() {} };
  globalThis.Element = class { closest() { return null; } };
  const { installShortcuts } = await import("../src/ui/shortcuts.js");
  let selectedAll = 0;
  installShortcuts({ selectAll: () => selectedAll++ });
  let prevented = false;
  listeners[0]({ key: "a", ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, defaultPrevented: false, target: new Element(), preventDefault: () => (prevented = true) });
  delete globalThis.document;
  delete globalThis.Element;
  assert.equal(selectedAll, 1);
  assert.equal(prevented, true);
});

test("presentation simulation includes editable text and only GRBL-supported geometry", () => {
  const source = createPresentationDocument();
  const documentModel = {
    ...source,
    elements: [
      { id: "label", type: "text", text: "CommBurn", xMm: 10, yMm: 20, fontSizeMm: 8, layerId: source.layers[0].id },
      { id: "frame", type: "rect", xMm: 20, yMm: 20, widthMm: 80, heightMm: 40, layerId: source.layers[0].id },
      { id: "rotated", type: "rect", xMm: 25, yMm: 25, widthMm: 5, heightMm: 5, rotationDeg: 20, layerId: source.layers[0].id }
    ]
  };

  const simulationDocument = createPresentationSimulationDocument(documentModel);
  const plan = planGrblJob(simulationDocument, { maxSpindleSpeed: 1000 });

  assert.deepEqual(simulationDocument.elements.map(({ id }) => id), ["label", "frame"]);
  assert.ok(plan.paths.some(({ elementId, kind }) => elementId === "label" && kind === "work"));
  assert.ok(plan.paths.some(({ kind }) => kind === "work"));
  assert.ok(plan.gcode.includes("G1"));
});

test("presentation starts with an empty metric document and a safe unlocked demo layer", () => {
  const documentModel = createPresentationDocument();

  assert.equal(documentModel.widthMm, 180);
  assert.equal(documentModel.heightMm, 120);
  assert.deepEqual(documentModel.elements, []);
  assert.equal(documentModel.layers[0].operation, "engrave");
  assert.equal(documentModel.layers[0].locked, false);
});

test("guided presentation drives real fields through typed and clicked sub-steps", () => {
  assert.deepEqual(
    PRESENTATION_STEPS.map(({ key }) => key),
    ["workspace", "text", "frame", "detail", "inspect", "preview", "simulate"]
  );
  assert.equal(new Set(PRESENTATION_STEPS.map(({ key }) => key)).size, PRESENTATION_STEPS.length);
  const kinds = new Set(["type", "choose", "click", "simulate"]);
  const elements = parseElements(readFileSync(new URL("../index.html", import.meta.url), "utf8"));
  const byId = elementsById(elements);
  for (const step of PRESENTATION_STEPS) {
    assert.ok(step.substeps.length > 0, `step ${step.key} must drive at least one control`);
    for (const substep of step.substeps) {
      assert.ok(kinds.has(substep.kind), `unknown substep kind ${substep.kind}`);
      const targetId = substep.target.replace(/^#/, "");
      assert.equal(byId.get(targetId)?.length, 1, `presentation target ${substep.target} must exist exactly once`);
    }
  }
  for (const catalog of [enCatalog, ptBrCatalog]) {
    for (const kind of kinds) {
      assert.equal(typeof catalog.ui.presentation.substeps[kind], "string", `locale must define substeps.${kind}`);
    }
  }
  const cursor = elements.find(
    (element) => element.tag === "img" && element.attributes.src?.endsWith("mouse-cursor-presentation.svg")
  );
  assert.ok(cursor, "presentation cursor image must be in the page");
  assert.ok(
    existsSync(new URL("../mouse-cursor-presentation.svg", import.meta.url)),
    "cursor asset must exist on disk"
  );
});

test("numeric field validation distinguishes parse, bounds, and step errors", () => {
  const field = (value, attributes = {}) => ({
    value,
    min: attributes.min ?? "",
    max: attributes.max ?? "",
    step: attributes.step ?? "",
    validity: attributes.validity ?? {}
  });

  assert.deepEqual(validateNumberField(field(" ")), { valid: false, code: "required" });
  assert.deepEqual(validateNumberField(field("NaN")), { valid: false, code: "invalid" });
  assert.deepEqual(validateNumberField(field("Infinity")), { valid: false, code: "invalid" });
  assert.deepEqual(validateNumberField(field("0", { min: "0.1" })), {
    valid: false, code: "minimum", minimum: 0.1
  });
  assert.deepEqual(validateNumberField(field("101", { max: "100" })), {
    valid: false, code: "maximum", maximum: 100
  });
  assert.deepEqual(validateNumberField(field("1.2", {
    step: "1", validity: { stepMismatch: true }
  })), { valid: false, code: "step", step: 1 });
  assert.deepEqual(validateNumberField(field("1.5", { min: "0.1", max: "10" })), {
    valid: true, value: 1.5
  });
});

test("numeric errors name the correct field and clear only its inline state", () => {
  const i18n = createI18n({ locale: "en", catalogs: { en: enCatalog }, fallbackLocale: "en" });
  const makeInput = (label) => {
    const children = [];
    const attributes = new Map();
    const field = {
      firstChild: { textContent: label },
      append(child) { children.push(child); },
      querySelector(selector) { return children.find((child) => `#${child.id}` === selector) ?? null; }
    };
    return {
      children,
      attributes,
      dataset: { unit: "mm" },
      closest(selector) { return selector === "label" ? field : null; },
      getAttribute(name) { return attributes.get(name) ?? null; },
      setAttribute(name, value) { attributes.set(name, value); },
      removeAttribute(name) { attributes.delete(name); },
      setCustomValidity(value) { this.customValidity = value; },
      field
    };
  };
  const previousDocument = globalThis.document;
  globalThis.document = {
    createElement() {
      return { setAttribute(name, value) { this[name] = value; }, remove() { this.removed = true; } };
    }
  };
  const width = makeInput("Width");
  const height = makeInput("Height");
  const result = { valid: false, code: "maximum", maximum: 50 };
  try {
    assert.equal(numberFieldErrorMessage(width, result, i18n.t), "Width must be at most 50 mm.");
    showNumberFieldError(width, result, i18n.t);
    showNumberFieldError(height, result, i18n.t);
    assert.equal(width.attributes.get("aria-invalid"), "true");
    assert.match(width.attributes.get("aria-describedby"), /number-field-error-/);
    assert.equal(width.children[0].textContent, "Width must be at most 50 mm.");
    clearNumberFieldError(width);
    assert.equal(width.attributes.has("aria-invalid"), false);
    assert.equal(width.attributes.has("aria-describedby"), false);
    assert.equal(width.customValidity, "");
    assert.equal(height.attributes.get("aria-invalid"), "true");
  } finally {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
});

test("layer panel keeps invalid values local and updates only after correction", () => {
  const previousDocument = globalThis.document;
  globalThis.document = {
    createElement() {
      return { setAttribute(name, value) { this[name] = value; }, remove() { this.removed = true; } };
    }
  };
  const children = [];
  const attributes = new Map();
  const fieldLabel = {
    firstChild: { textContent: "Feed rate" },
    append(child) { children.push(child); },
    querySelector(selector) { return children.find((child) => `#${child.id}` === selector) ?? null; }
  };
  const layerItem = { dataset: { layerId: "engrave" } };
  let updates = 0;
  const panel = new LayersPanel({ addEventListener() {} }, {
    onUpdate() { updates += 1; },
    t: (key, values) => `${values.label} ${values.minimum}${values.unit}`
  });
  const input = {
    type: "number",
    value: "0.5",
    min: "1",
    max: "",
    step: "1",
    validity: { rangeUnderflow: true },
    dataset: { layerProperty: "feedMmPerMinute", unit: "mm/min" },
    closest(selector) {
      if (selector === "[data-layer-property]") return this;
      if (selector === "[data-layer-id]") return layerItem;
      if (selector === "label") return fieldLabel;
      return null;
    },
    getAttribute(name) { return attributes.get(name) ?? null; },
    setAttribute(name, value) { attributes.set(name, value); },
    removeAttribute(name) { attributes.delete(name); },
    setCustomValidity(value) { this.customValidity = value; },
    focus() { this.focused = true; }
  };

  try {
    panel.handleChange({ target: input });
    assert.equal(updates, 0);
    assert.equal(input.focused, true);
    assert.equal(attributes.get("aria-invalid"), "true");
    assert.equal(children[0].textContent, "Feed rate 1 mm/min");

    input.value = "300";
    input.validity = {};
    panel.handleChange({ target: input });
    assert.equal(updates, 1);
    assert.equal(attributes.has("aria-invalid"), false);
    assert.equal(input.customValidity, "");
  } finally {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
});

test("inspector identifies visual SVG objects without confusing raster images", () => {
  assert.deepEqual(getInspectorSections({ type: "svg-image" }), {
    isText: false,
    isPath: false,
    isImage: false,
    isSvgImage: true
  });
  assert.equal(getInspectorSections({ type: "image" }).isSvgImage, false);
  assert.equal(getInspectorSections(null).isSvgImage, false);
});

test("desktop plugins register UI elements in named extension slots", async () => {
  const element = { nodeType: 1, dataset: {}, remove() {} };
  const mounted = [];
  let context;
  const result = await loadDesktopPlugins({
    fetchImpl: async (url) => {
      assert.equal(url, "/api/plugins");
      return {
        ok: true,
        json: async () => ({ plugins: [{
          id: "demo-plugin",
          name: "Demo",
          version: "1.0.0",
          apiVersion: 1,
          url: "/desktop-plugins/demo-plugin/plugin.mjs"
        }] })
      };
    },
    documentRef: {
      querySelector: (selector) => selector === '[data-extension-slot="canvas-header"]'
        ? { append: (child) => mounted.push(child) }
        : null
    },
    importModule: async (url) => {
      assert.equal(url, "/desktop-plugins/demo-plugin/plugin.mjs");
      return { activate: (pluginContext) => {
        context = pluginContext;
        pluginContext.registerExtension("canvas-header", element);
      } };
    },
    documentApi: { get: () => ({ widthMm: 10 }) }
  });

  assert.deepEqual(result.loaded, [{ id: "demo-plugin", name: "Demo", version: "1.0.0" }]);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(mounted, [element]);
  assert.equal(element.dataset.pluginId, "demo-plugin");
  assert.equal(context.apiVersion, 1);
  assert.deepEqual(context.document.get(), { widthMm: 10 });
});

test("desktop plugins receive their own translations and follow the active locale", async () => {
  const coreI18n = createI18n({
    locale: "en",
    catalogs: { en: { common: {} }, "pt-BR": { common: {} } },
    fallbackLocale: "en"
  });
  let context;
  const observedLocales = [];
  const plugin = {
    id: "localized-plugin",
    name: "Localized",
    version: "1.0.0",
    apiVersion: 1,
    url: "/desktop-plugins/localized-plugin/plugin.mjs",
    localeUrls: {
      en: "/desktop-plugins/localized-plugin/locales/en.json",
      "pt-BR": "/desktop-plugins/localized-plugin/locales/pt-BR.json"
    }
  };
  const response = (body) => ({ ok: true, json: async () => body });
  await loadDesktopPlugins({
    i18n: coreI18n,
    documentRef: { querySelector: () => null },
    fetchImpl: async (url) => {
      if (url === "/api/plugins") return response({ plugins: [plugin] });
      if (url === plugin.localeUrls.en) return response({ greeting: "Hello", fallback: "English fallback" });
      if (url === plugin.localeUrls["pt-BR"]) return response({ greeting: "Olá" });
      throw new Error(`Unexpected URL: ${url}`);
    },
    importModule: async () => ({ activate: (pluginContext) => {
      context = pluginContext;
      observedLocales.push(pluginContext.i18n.locale, pluginContext.i18n.t("greeting"));
      pluginContext.i18n.onLocaleChange((locale) => observedLocales.push(locale, pluginContext.i18n.t("greeting")));
    } })
  });

  coreI18n.setLocale("pt-BR");
  assert.deepEqual(observedLocales, ["en", "Hello", "pt-BR", "Olá"]);
  assert.equal(context.i18n.locale, "pt-BR");
  assert.equal(context.i18n.t("fallback"), "English fallback");
  let notifications = 0;
  const unsubscribe = context.i18n.onLocaleChange(() => { notifications += 1; });
  unsubscribe();
  coreI18n.setLocale("en");
  assert.equal(notifications, 0);
});

test("static builds without the plugin API load nothing and report no error", async () => {
  const result = await loadDesktopPlugins({
    documentRef: { querySelector: () => null },
    fetchImpl: async () => ({ ok: false, status: 404 })
  });
  assert.deepEqual(result, { loaded: [], errors: [] });
});

test("a failing plugin list is still reported as an error", async () => {
  await assert.rejects(loadDesktopPlugins({
    documentRef: { querySelector: () => null },
    fetchImpl: async () => ({ ok: false, status: 500 })
  }), /500/);
});

test("desktop plugin activation errors are isolated and reported", async () => {
  const result = await loadDesktopPlugins({
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({ plugins: [{
        id: "broken-plugin",
        name: "Broken",
        version: "1.0.0",
        apiVersion: 1,
        url: "/desktop-plugins/broken-plugin/plugin.mjs"
      }] })
    }),
    documentRef: { querySelector: () => null },
    importModule: async () => ({ activate: ({ registerExtension }) => {
      registerExtension("unknown-slot", { nodeType: 1, dataset: {}, remove() {} });
    } })
  });

  assert.deepEqual(result.loaded, []);
  assert.equal(result.errors[0].id, "broken-plugin");
  assert.match(result.errors[0].message, /desconhecido/);
});

test("document history tracks unsaved edits and returns clean after undo to the saved state", () => {
  const history = new DocumentHistory({ objects: [] });
  assert.equal(history.isDirty(), true);
  history.markSaved({ path: "/tmp/a.commburn.json" });
  assert.equal(history.isDirty(), false);
  assert.deepEqual(history.fileTarget, { path: "/tmp/a.commburn.json" });
  history.push({ objects: [{ id: 1 }] });
  assert.equal(history.isDirty(), true);
  history.undo();
  assert.equal(history.isDirty(), false);
  history.reset({ objects: [] });
  assert.equal(history.fileTarget, null);
});

test("sidebar notice log and layer submenu exist once and translate in both locales", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const byId = elementsById(parseElements(html));
  for (const id of ["notice-log-text", "copy-notice", "context-layer-list"]) {
    assert.equal(byId.get(id)?.length, 1, `#${id} must exist exactly once`);
  }
  assert.equal(byId.get("notice-log-text")[0].tag, "textarea");
  assert.ok("readonly" in byId.get("notice-log-text")[0].attributes);
  assert.equal(byId.get("context-layer-list")[0].attributes.role, "menu");

  const catalogs = { en: enCatalog, "pt-BR": ptBrCatalog };
  for (const locale of ["en", "pt-BR"]) {
    const dom = fakeDomFromHtml(html);
    const i18n = createI18n({ locale, catalogs, fallbackLocale: "en" });
    translateDom(dom, i18n);
    assert.equal(dom.byId("copy-notice").textNode.nodeValue.trim(), i18n.t("ui.notice.copy"));
    assert.equal(dom.byId("notice-log-text").getAttribute("aria-label"), i18n.t("ui.notice.text"));
    assert.equal(dom.byId("context-layer-list").getAttribute("aria-label"), i18n.t("ui.contextMenu.layers"));
    for (const key of [
      "ui.layers.operation.raster",
      "ui.layers.rasterLocked",
      "ui.contextMenu.moveToLayer",
      "ui.contextMenu.layers"
    ]) {
      assert.notEqual(i18n.t(key), key, `${locale} is missing ${key}`);
    }
  }
});

test("font picker shows a dropdown chevron so the text input reads as a list selector", () => {
  const rules = parseCssRules(readFileSync(new URL("../src/styles.css", import.meta.url), "utf8"));
  const chevron = declarationsFor(rules, ".font-picker::after");
  assert.ok(chevron, "styles.css must define the font picker chevron");
  assert.equal(chevron.position, "absolute");
  assert.equal(chevron["pointer-events"], "none");
  assert.ok(declarationsFor(rules, ".font-picker input")["padding-right"], "font picker input must reserve space for the chevron");
});

test("quick properties panel floats over the canvas instead of resizing the stage", () => {
  const rules = parseCssRules(readFileSync(new URL("../src/styles.css", import.meta.url), "utf8"));
  const declarations = declarationsFor(rules, ".quick-properties");
  assert.ok(declarations, "styles.css must define .quick-properties");
  assert.equal(declarations.position, "absolute");
  assert.equal(declarationsFor(rules, ".quick-properties[hidden]").display, "none");
});

test("stage background accepts only hex colours and defaults to white", async () => {
  const {
    normalizeStageBackground,
    normalizeStageBackgroundMode,
    applyStageBackground,
    applyStageBackgroundMode,
    STAGE_BACKGROUND_DEFAULT,
    STAGE_BACKGROUND_MODE_DEFAULT
  } = await import("../src/ui/stage-background.js");
  assert.equal(STAGE_BACKGROUND_DEFAULT, "#ffffff");
  assert.equal(normalizeStageBackground("#1A2B3C"), "#1a2b3c");
  assert.equal(normalizeStageBackground("red"), "#ffffff");
  assert.equal(normalizeStageBackground("#fff"), "#ffffff");
  assert.equal(normalizeStageBackground(undefined), "#ffffff");
  assert.equal(STAGE_BACKGROUND_MODE_DEFAULT, "color");
  assert.equal(normalizeStageBackgroundMode("checkerboard"), "checkerboard");
  assert.equal(normalizeStageBackgroundMode("unknown"), "color");

  const props = new Map();
  const artboard = {
    style: { setProperty: (k, v) => props.set(k, v) },
    setAttribute: (k, v) => props.set(k, v)
  };
  applyStageBackground(artboard, "#00FF00");
  applyStageBackgroundMode(artboard, "checkerboard");
  assert.equal(props.get("--artboard-bg"), "#00ff00");
  assert.equal(props.get("data-background-mode"), "checkerboard");
});

test("stage background is not overridden by the editor theme", () => {
  const rules = parseCssRules(readFileSync(new URL("../src/styles.css", import.meta.url), "utf8"));
  assert.equal(declarationsFor(rules, ".artboard").background, "var(--artboard-bg, #ffffff)");
  assert.equal(
    declarationsFor(rules, '.artboard[data-background-mode="checkerboard"] #artboard-checkerboard').visibility,
    "visible"
  );
  assert.equal(
    declarationsFor(rules, '.artboard:not([data-background-mode="checkerboard"]) #artboard-checkerboard').visibility,
    "hidden"
  );
});

test("system font listing reports unsupported, failed, sorted families, and caches authorized names", async () => {
  const {
    cacheSystemFontFamilies,
    listSystemFontFamilies,
    readCachedSystemFontFamilies,
    SYSTEM_FONT_CACHE_KEY
  } = await import("../src/ui/font-options.js");
  assert.deepEqual(await listSystemFontFamilies({}), { status: "unsupported", families: [] });
  assert.deepEqual(
    await listSystemFontFamilies({ queryLocalFonts: async () => { throw new Error("denied"); } }),
    { status: "failed", families: [] }
  );
  assert.deepEqual(
    await listSystemFontFamilies({
      queryLocalFonts: async () => [
        { family: "Verdana", fullName: "Verdana Bold" },
        { family: "Arial", fullName: "Arial" },
        { family: "Verdana", fullName: "Verdana" },
        { family: "" }
      ]
    }),
    { status: "loaded", families: ["Arial", "Verdana"] }
  );

  const values = new Map([[SYSTEM_FONT_CACHE_KEY, "not-json"]]);
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value)
  };
  assert.deepEqual(readCachedSystemFontFamilies(storage), []);
  assert.equal(cacheSystemFontFamilies(storage, ["Verdana", "Arial", "Verdana", ""]), true);
  assert.deepEqual(readCachedSystemFontFamilies(storage), ["Arial", "Verdana"]);
});

test("missing font families are listed once per name, only for text objects that lack the font", async () => {
  const { missingFontFamilies } = await import("../src/font-availability.js");
  const elements = [
    { id: "a", type: "text", fontFamily: "Zapfino" },
    { id: "b", type: "text", fontFamily: "Zapfino" },
    { id: "c", type: "text", fontFamily: "Arial" },
    { id: "d", type: "rect" },
    { id: "e", type: "text", fontFamily: "Papyrus" }
  ];
  assert.deepEqual(missingFontFamilies(elements, new Set(["a", "b", "d", "e"])), ["Zapfino", "Papyrus"]);
  assert.deepEqual(missingFontFamilies(elements, new Set()), []);
});

test("desktop permission requests are granted only to the local server origin", async () => {
  const { isTrustedPermissionRequest } = await import("../src/core/desktop-permissions.mjs");
  const origin = "http://127.0.0.1:4173";
  assert.equal(isTrustedPermissionRequest("http://127.0.0.1:4173/", origin), true);
  assert.equal(isTrustedPermissionRequest("http://127.0.0.1:4173", origin), true);
  assert.equal(isTrustedPermissionRequest("http://127.0.0.1:9999/", origin), false);
  assert.equal(isTrustedPermissionRequest("https://example.com/", origin), false);
  assert.equal(isTrustedPermissionRequest("", origin), false);
  assert.equal(isTrustedPermissionRequest(undefined, origin), false);
});

test("loading a project or SVG warns about fonts missing on this computer", async () => {
  const { missingFontNoticeText } = await import("../src/font-availability.js");
  const elements = [
    { id: "a", type: "text", fontFamily: "Zapfino" },
    { id: "b", type: "text", fontFamily: "Papyrus" },
    { id: "c", type: "text", fontFamily: "Arial" },
    { id: "d", type: "rect" }
  ];
  const catalogs = { en: enCatalog, "pt-BR": ptBrCatalog };
  for (const locale of ["en", "pt-BR"]) {
    const i18n = createI18n({ locale, catalogs, fallbackLocale: "en" });
    const notice = missingFontNoticeText(elements, new Set(["a", "b", "d"]), i18n.t);
    assert.ok(notice.startsWith(" "), "notice is a suffix appended to the load message");
    assert.ok(notice.includes("Zapfino, Papyrus"), notice);
    assert.ok(!notice.includes("Arial"), notice);
    assert.equal(missingFontNoticeText(elements, new Set(), i18n.t), "");
  }
});

test("text creation and inspector expose accessible, previewable font pickers and bold/italic toggles", async () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const elements = parseElements(html);
  const byId = elementsById(elements);
  for (const id of ["new-font-bold", "new-font-italic", "object-font-bold", "object-font-italic"]) {
    assert.equal(byId.get(id)?.length, 1, `#${id} must exist exactly once`);
    assert.equal(byId.get(id)[0].attributes.type, "checkbox");
  }
  for (const id of ["load-system-fonts", "font-list-status"]) {
    assert.equal(byId.get(id)?.length, 1, `#${id} must exist exactly once`);
  }
  assert.equal(byId.has("font-family-options"), false, "font picker listbox is created by script, not a datalist");
  for (const id of ["font-family", "object-font"]) {
    assert.equal(byId.get(id)[0].attributes.type, "text");
  }

  // The picker wires combobox semantics and renders previewable options.
  const { createFontPicker } = await import("../src/ui/font-options.js");
  const makeElement = () => {
    const element = {
      children: [],
      dataset: {},
      style: {},
      attributes: new Map(),
      listeners: new Map(),
      className: "",
      hidden: false,
      append(...children) {
        element.children.push(...children);
      },
      replaceChildren() {
        element.children = [];
      },
      setAttribute(name, value) {
        element.attributes.set(name, value);
      },
      removeAttribute(name) {
        element.attributes.delete(name);
      },
      addEventListener(type, handler) {
        element.listeners.set(type, handler);
      },
      querySelector(selector) {
        return element.children.find((child) => `.${child.className}` === selector) ?? null;
      },
      querySelectorAll(selector) {
        return selector === '[role="option"]'
          ? element.children.filter((child) => child.attributes.get("role") === "option")
          : [];
      },
      getBoundingClientRect: () => ({ top: 0, bottom: 100 }),
      contains: () => false,
      scrollIntoView() {},
      focus() {
        element.focusCount = (element.focusCount ?? 0) + 1;
      },
      blur() {
        element.blurCount = (element.blurCount ?? 0) + 1;
      },
      click() {
        element.listeners.get("click")?.();
      },
      dispatchEvent() {
        return true;
      }
    };
    return element;
  };
  const created = [];
  const documentListeners = new Map();
  const ownerDocument = {
    createElement: () => {
      const element = makeElement();
      created.push(element);
      return element;
    },
    addEventListener(type, handler) {
      documentListeners.set(type, handler);
    },
    activeElement: null
  };
  const input = makeElement();
  input.id = "font-family";
  input.value = "";
  input.ownerDocument = ownerDocument;
  input.parentNode = { insertBefore() {} };
  createFontPicker(input, {
    getFonts: () => [{ family: "Arial" }, { family: "Verdana" }],
    fontFaceSet: null,
    emptyText: "No fonts"
  });
  assert.equal(input.attributes.get("role"), "combobox");
  assert.equal(input.attributes.get("aria-controls"), "font-family-options");
  input.listeners.get("focus")();
  assert.equal(input.attributes.get("aria-expanded"), "true");

  // Choosing an option leaves the field, so keyboard tool shortcuts are not typed into the font name.
  const firstOption = created.find((element) => element.attributes.get("role") === "option");
  firstOption.click();
  assert.equal(input.value, "Arial");
  assert.equal(input.blurCount, 1);
  assert.equal(input.focusCount ?? 0, 0, "the picker must not refocus the field after a choice");

  // A canvas click while the field has focus releases it, so tool keys are not typed into the name.
  ownerDocument.activeElement = input;
  documentListeners.get("pointerdown")({ target: {} });
  assert.equal(input.blurCount, 2);
  ownerDocument.activeElement = null;

  // Bold/italic choices survive into the rendered document.
  const documentModel = createDocument({
    widthMm: 100,
    heightMm: 50,
    elements: [
      {
        id: "label",
        type: "text",
        text: "CommBurn",
        xMm: 10,
        yMm: 20,
        fontSizeMm: 8,
        fontFamily: "sans-serif",
        fontWeight: "bold",
        fontStyle: "italic"
      }
    ]
  });
  const svg = renderSvg(documentModel);
  assert.match(svg, /font-weight="bold"/);
  assert.match(svg, /font-style="italic"/);
});

test("job reference worker announces readiness before answering requests", async () => {
  const sent = [];
  const listeners = [];
  globalThis.self = {
    postMessage: (message) => sent.push(message),
    addEventListener: (type, listener) => listeners.push([type, listener])
  };
  try {
    await import("../src/ui/job-reference-worker.js");
    assert.deepEqual(sent[0], { ready: true });
    const [, onMessage] = listeners.find(([type]) => type === "message");
    onMessage({ data: { id: 4, documentModel: { widthMm: 10, heightMm: 10, origin: { xMm: 0, yMm: 0 }, layers: [], elements: [] }, settings: {} } });
    assert.equal(sent[1].id, 4);
    assert.equal(typeof sent[1].error, "string");
  } finally {
    delete globalThis.self;
  }
});

test("Posição e sentido lives only in the Machine GRBL panel", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const elements = parseElements(html);
  const byId = elementsById(elements);
  const panel = byId.get("machine-jog-coordinates")?.[0];
  const jogPanel = byId.get("machine-jog-panel")?.[0];
  assert.ok(panel && jogPanel && panel.index < jogPanel.index, "coordinate panel must precede the jog panel");
  for (const id of ["origin", "flip-x", "flip-y", "start-mode"]) {
    assert.equal(byId.get(id)?.length, 1, `#${id} must exist exactly once`);
    const element = byId.get(id)[0];
    assert.ok(element.index > panel.index && element.index < jogPanel.index, `#${id} must be inside the machine panel`);
  }
  assert.equal(
    elements.some((element) => element.attributes["data-ui-module"] === "document-coordinates"),
    false,
    "no duplicate sidebar coordinate panel"
  );
  assert.equal(elements.filter((element) => element.attributes["data-origin-corner"] === "top-left").length, 1);
  const catalogs = { en: enCatalog, "pt-BR": ptBrCatalog };
  for (const locale of ["en", "pt-BR"]) {
    const dom = fakeDomFromHtml(html);
    const i18n = createI18n({ locale, catalogs, fallbackLocale: "en" });
    translateDom(dom, i18n);
    const labels = dom.elements
      .filter((element) => ["ui.document.flipX", "ui.document.flipY"].includes(element.attributes.get("data-i18n")))
      .map((element) => element.textNode.nodeValue.trim());
    assert.deepEqual(labels.sort(), [i18n.t("ui.document.flipX"), i18n.t("ui.document.flipY")].sort());
  }
});
