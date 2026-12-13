import test from "node:test";
import assert from "node:assert/strict";
import { attachStagePan } from "../src/ui/stage-pan.js";

function fakeTarget() {
  const handlers = new Map();
  return {
    handlers,
    attributes: new Map(),
    addEventListener(name, handler) { handlers.set(name, handler); },
    setAttribute(name, value) { this.attributes.set(name, value); },
    setPointerCapture() {}
  };
}

function setup() {
  const stage = { ...fakeTarget(), scrollLeft: 0, scrollTop: 0 };
  const toggle = fakeTarget();
  const canvas = { cancelled: 0, cancelInteraction() { this.cancelled += 1; } };
  attachStagePan(stage, canvas, toggle);
  const send = (name, pointerId, clientX, clientY, pointerType = "touch") => stage.handlers.get(name)({
    pointerId, clientX, clientY, pointerType, button: 0,
    stopPropagation() {}, preventDefault() {}
  });
  return { stage, toggle, canvas, send };
}

test("two fingers dragging together scroll the stage and cancel any object edit in progress", () => {
  const { stage, canvas, send } = setup();
  send("pointerdown", 1, 100, 100);
  send("pointerdown", 2, 200, 100);
  assert.equal(canvas.cancelled, 1);
  send("pointermove", 1, 90, 100);
  send("pointermove", 2, 190, 100);
  assert.equal(stage.scrollLeft, 10);
  assert.equal(stage.scrollTop, 0);
});

test("the move-view toggle makes one finger drag scroll the stage", () => {
  const { stage, toggle, send } = setup();
  toggle.handlers.get("click")();
  send("pointerdown", 1, 50, 50, "mouse");
  send("pointermove", 1, 40, 30, "mouse");
  assert.equal(stage.scrollLeft, 10);
  assert.equal(stage.scrollTop, 20);
});

test("a single finger without the move-view toggle is left to the canvas", () => {
  const { stage, send } = setup();
  let stopped = false;
  stage.handlers.get("pointerdown")({
    pointerId: 1, clientX: 50, clientY: 50, pointerType: "touch", button: 0,
    stopPropagation() { stopped = true; }, preventDefault() {}
  });
  assert.equal(stopped, false);
  send("pointermove", 1, 10, 10);
  assert.equal(stage.scrollLeft, 0);
});
