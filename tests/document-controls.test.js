import assert from "node:assert/strict";
import test from "node:test";
import { createDocumentControls } from "../src/ui/document-controls.js";

function makeElement(id = "") {
  const element = {
    id,
    value: "",
    checked: false,
    hidden: false,
    textContent: "",
    className: "",
    children: [],
    dataset: {},
    attributes: new Map(),
    listeners: new Map(),
    style: {
      properties: new Map(),
      setProperty(name, value) { this.properties.set(name, value); }
    },
    append(...children) { element.children.push(...children); },
    replaceChildren() { element.children = []; },
    setAttribute(name, value) {
      element.attributes.set(name, value);
      if (name === "data-background-mode") element.dataset.backgroundMode = value;
    },
    removeAttribute(name) { element.attributes.delete(name); },
    addEventListener(type, handler) { element.listeners.set(type, handler); },
    dispatchEvent(event) { element.dispatched = event?.type; return true; },
    querySelector: () => null,
    querySelectorAll: () => [],
    getBoundingClientRect: () => ({ top: 0, bottom: 100 }),
    contains: () => false,
    scrollIntoView() {},
    focus() {},
    click() { element.listeners.get("click")?.(); }
  };
  return element;
}

function setup(storage = new Map()) {
  const elements = new Map();
  const originButtons = ["top-left", "top-right", "bottom-left", "bottom-right"].map((corner) => {
    const button = makeElement();
    button.dataset.originCorner = corner;
    return button;
  });
  const anchorButtons = ["top-left", "center"].map((point) => {
    const button = makeElement();
    button.dataset.anchorPoint = point;
    return button;
  });
  const ownerDocument = { createElement: () => makeElement(), addEventListener() {} };
  globalThis.document = {
    fonts: null,
    createElement: () => makeElement(),
    querySelectorAll: (selector) =>
      selector === "[data-origin-corner]" ? originButtons :
      selector === "[data-anchor-point]" ? anchorButtons : []
  };
  globalThis.window = {};
  globalThis.localStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value)
  };
  const byId = (id) => {
    if (!elements.has(id)) {
      const element = makeElement(id);
      element.ownerDocument = ownerDocument;
      element.parentNode = { insertBefore() {} };
      elements.set(id, element);
    }
    return elements.get(id);
  };
  const controls = createDocumentControls({
    byId,
    i18n: { t: (key) => key }
  });
  return { controls, elements, originButtons, anchorButtons, storage };
}

function teardown() {
  delete globalThis.document;
  delete globalThis.window;
  delete globalThis.localStorage;
}

test("origin corner buttons and flips round-trip through readOrigin/setOrigin", () => {
  const { controls, originButtons } = setup();
  try {
    controls.setOrigin({ corner: "bottom-right", flipX: true, flipY: false });
    assert.deepEqual(controls.readOrigin(), { corner: "bottom-right", flipX: true, flipY: false });
    assert.equal(originButtons[3].attributes.get("aria-checked"), "true");
    assert.equal(originButtons[0].attributes.get("aria-checked"), "false");
    originButtons[1].click();
    assert.equal(controls.readOrigin().corner, "top-right");
  } finally { teardown(); }
});

test("start anchor buttons update the hidden input and aria state", () => {
  const { controls, elements, anchorButtons } = setup();
  try {
    anchorButtons[1].click();
    assert.equal(elements.get("start-anchor").value, "center");
    assert.equal(anchorButtons[1].attributes.get("aria-checked"), "true");
    controls.setStartAnchor("top-left");
    assert.equal(elements.get("start-anchor").value, "top-left");
  } finally { teardown(); }
});

test("stage background restores stored color and checkerboard mode, and persists changes", () => {
  const storage = new Map([
    ["commburn.stageBackground", "#AABBCC"],
    ["commburn.stageBackgroundMode", "checkerboard"]
  ]);
  const { controls, elements } = setup(storage);
  try {
    assert.equal(elements.get("stage-background").value, "#aabbcc");
    assert.equal(controls.artboard.style.properties.get("--artboard-bg"), "#aabbcc");
    assert.equal(controls.artboard.dataset.backgroundMode, "checkerboard");
    assert.equal(elements.get("checkerboard-toggle").attributes.get("aria-pressed"), "true");
    elements.get("checkerboard-toggle").click();
    assert.equal(controls.artboard.dataset.backgroundMode, "color");
    assert.equal(storage.get("commburn.stageBackgroundMode"), "color");
  } finally { teardown(); }
});

test("font choices list built-ins before cached system families without duplicates", () => {
  const storage = new Map([["commburn.systemFontFamilies.v1", JSON.stringify(["Arial", "Fira Code"])]]);
  const { controls } = setup(storage);
  try {
    const families = controls.getFontChoices().map(({ family }) => family);
    assert.deepEqual(families.slice(0, 3), ["sans-serif", "serif", "monospace"]);
    assert.equal(families.filter((family) => family === "Arial").length, 1);
    assert.ok(families.includes("Fira Code"));
  } finally { teardown(); }
});

test("font choices list the common system families labelled as not outline-capable", () => {
  const { controls } = setup(new Map());
  try {
    const choices = controls.getFontChoices();
    assert.deepEqual(choices.slice(0, 3).map(({ family }) => family), ["sans-serif", "serif", "monospace"]);
    const courier = choices.find(({ family }) => family === "Courier New");
    assert.ok(courier);
    assert.equal(courier.label, "ui.creation.systemFontChoice");
  } finally { teardown(); }
});
