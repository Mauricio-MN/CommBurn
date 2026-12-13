import assert from "node:assert/strict";
import test from "node:test";
import { createMachineControls } from "../src/ui/machine-controls.js";

// Characterization of the machine controls extracted from app.js: jog pad
// direction signs, control enable/disable guards, controller settings and
// the machine state line. Behaviour asserted is the current behaviour.

function element(id) {
  return {
    id,
    value: "",
    hidden: false,
    disabled: false,
    checked: false,
    textContent: "",
    title: "",
    dataset: {},
    setAttribute(name, value) { this[name] = value; }
  };
}

function setup(overrides = {}) {
  const elements = new Map();
  const byId = (id) => {
    if (!elements.has(id)) elements.set(id, element(id));
    return elements.get(id);
  };
  const jogButtons = ["up", "down", "left", "right"].map((direction) => {
    const button = element(`jog-${direction}`);
    button.dataset.jogScreenDirection = direction;
    button.dataset.jogAxis = direction === "up" || direction === "down" ? "Y" : "X";
    return button;
  });
  const jobButtons = ["pause", "resume", "stop"].map((action) => {
    const button = element(`job-${action}`);
    button.dataset.machineJobControl = action;
    return button;
  });
  const state = {
    currentDocument: { widthMm: 180, heightMm: 120, layers: [{ id: "l1", enabled: true }] },
    machineStateParts: [() => "disconnected"],
    machineConnected: false,
    machineSimulation: false,
    machineBusy: false,
    machineJogPending: false,
    machineResetFailed: false,
    missingFontElementIds: new Set(),
    machineJobPaused: false,
    machineJobStopRequested: false,
    machineSimulationLive: false,
    controllerLaserMode: null,
    controllerMotionSettings: null,
    controllerJogAxes: [],
    ...overrides
  };
  const notices = [];
  const ctx = {
    byId,
    i18n: { t: (key, values) => values && Object.keys(values).length ? `${key}:${JSON.stringify(values)}` : key },
    readOrigin: () => ({ corner: "bottom-left", flipX: false, flipY: false }),
    machineJogButtons: jogButtons,
    MACHINE_JOG_PAD_DIRECTIONS: {
      up: { axis: "Y", arrow: "↑", multiplier: -1, label: "jogScreenUp" },
      down: { axis: "Y", arrow: "↓", multiplier: 1, label: "jogScreenDown" },
      left: { axis: "X", arrow: "←", multiplier: -1, label: "jogScreenLeft" },
      right: { axis: "X", arrow: "→", multiplier: 1, label: "jogScreenRight" }
    },
    machineState: byId("machine-state"),
    connectButton: byId("connect-machine"),
    simulateMachineButton: byId("simulate-machine"),
    disconnectButton: byId("disconnect-machine"),
    serialPathInput: byId("serial-path"),
    startMachineButton: byId("start-machine-job"),
    machineJobControlButtons: jobButtons,
    machineJogFeed: byId("machine-jog-feed"),
    safetyCheckbox: byId("safety-confirmed"),
    showNotice: (message) => notices.push(message),
    formatError: (error) => String(error?.message ?? error)
  };
  for (const name of Object.keys(state)) {
    Object.defineProperty(ctx, name, {
      get() { return state[name]; },
      set(value) { state[name] = value; }
    });
  }
  byId("machine-smax").value = "1000";
  byId("laser-power-mode").value = "M3";
  return { module: createMachineControls(ctx), state, byId, jogButtons, jobButtons, notices };
}

test("jog pad direction follows the machine frame axis signs", () => {
  const { module, jogButtons } = setup();
  const frame = module.getJogCoordinateFrame();
  // bottom-left origin, no flips: X grows right, Y grows up on screen.
  assert.equal(frame.xDirection, 1);
  assert.equal(frame.yDirection, -1);
  const byDirection = Object.fromEntries(jogButtons.map((b) => [b.dataset.jogScreenDirection, b]));
  assert.equal(module.machineJogDirection(byDirection.up, frame), 1);
  assert.equal(module.machineJogDirection(byDirection.down, frame), -1);
  assert.equal(module.machineJogDirection(byDirection.left, frame), -1);
  assert.equal(module.machineJogDirection(byDirection.right, frame), 1);
  // Buttons without a pad direction fall back to their raw dataset sign.
  assert.equal(module.machineJogDirection({ dataset: { jogDirection: "-1" } }, frame), -1);
});

test("jog direction labels show arrow, axis and signed direction", () => {
  const { module, jogButtons } = setup();
  module.updateJogDirectionLabels();
  assert.deepEqual(jogButtons.map((b) => b.textContent), ["↑Y+", "↓Y−", "←X−", "→X+"]);
  assert.match(jogButtons[0].title, /jogScreenUp/);
});

test("disconnected controls cannot start, jog or read the machine", () => {
  const { module, byId, jogButtons } = setup();
  module.updateMachineControls();
  assert.equal(byId("connect-machine").disabled, false);
  assert.equal(byId("disconnect-machine").disabled, true);
  assert.equal(byId("start-machine-job").disabled, true);
  assert.equal(byId("read-machine-settings").disabled, true);
  assert.equal(byId("machine-jog-panel").hidden, true);
  assert.ok(jogButtons.every((b) => b.disabled));
});

test("connected with safety confirmed enables start and jog for known axes", () => {
  const { module, byId, jogButtons } = setup({
    machineConnected: true,
    controllerJogAxes: [{ axis: "X", travelMm: 300, maxFeedMmPerMinute: 3000 }]
  });
  byId("safety-confirmed").checked = true;
  module.updateMachineControls();
  assert.equal(byId("start-machine-job").disabled, false);
  assert.equal(byId("machine-jog-panel").hidden, false);
  const xButtons = jogButtons.filter((b) => b.dataset.jogAxis === "X");
  const yButtons = jogButtons.filter((b) => b.dataset.jogAxis === "Y");
  assert.ok(xButtons.every((b) => !b.disabled && !b.hidden));
  assert.ok(yButtons.every((b) => b.disabled && b.hidden));
  assert.equal(byId("machine-jog-pad").hidden, false);
  assert.equal(byId("machine-jog-z").hidden, true);
});

test("missing fonts and M4 without laser mode block sending", () => {
  const { module, byId } = setup({
    machineConnected: true,
    missingFontElementIds: new Set(["el-1"])
  });
  byId("safety-confirmed").checked = true;
  module.updateMachineControls();
  assert.equal(byId("start-machine-job").disabled, true);
  assert.equal(byId("simulate-machine").disabled, true);
  assert.equal(byId("missing-font-status").hidden, false);

  const dynamic = setup({ machineConnected: true, controllerLaserMode: 0 });
  dynamic.byId("safety-confirmed").checked = true;
  dynamic.byId("laser-power-mode").value = "M4";
  dynamic.module.updateMachineControls();
  assert.equal(dynamic.byId("start-machine-job").disabled, true);
  assert.match(dynamic.byId("laser-power-mode-status").textContent, /powerModeDisabled/);
});

test("job control buttons follow busy, paused and stopping state", () => {
  const running = setup({ machineConnected: true, machineBusy: true });
  running.module.updateMachineControls();
  assert.deepEqual(running.jobButtons.map((b) => b.disabled), [false, true, false]);
  const paused = setup({ machineConnected: true, machineBusy: true, machineJobPaused: true });
  paused.module.updateMachineControls();
  assert.deepEqual(paused.jobButtons.map((b) => b.disabled), [true, false, false]);
  const stopping = setup({ machineConnected: true, machineBusy: true, machineJobStopRequested: true });
  stopping.module.updateMachineControls();
  assert.deepEqual(stopping.jobButtons.map((b) => b.disabled), [true, true, true]);
});

test("applyControllerSettings records laser mode, jog axes and S max", () => {
  const { module, state, byId } = setup();
  const settings = { $30: 1000, $32: 1, $110: 3000, $111: 2500, $120: 500, $121: 500, $11: 0.01, $130: 300, $131: 200 };
  assert.equal(module.applyControllerSettings(settings), true);
  assert.equal(state.controllerLaserMode, 1);
  assert.equal(state.controllerMotionSettings, settings);
  assert.deepEqual(state.controllerJogAxes.map(({ axis }) => axis), ["X", "Y"]);
  assert.equal(byId("machine-smax").value, "1000");
  assert.equal(module.applyControllerSettings(null), false);
  assert.equal(state.controllerLaserMode, null);
  assert.deepEqual(state.controllerJogAxes, []);
});

test("machine state line composes translated parts and appends", () => {
  const { module, byId } = setup();
  module.setMachineState("ui.machine.connected");
  assert.equal(byId("machine-state").textContent, "ui.machine.connected");
  module.appendMachineState("ui.machine.settingsRead", { value: 1000 });
  assert.match(byId("machine-state").textContent, /^ui\.machine\.connected ui\.machine\.settingsRead:/);
  module.setMachineStateText("raw");
  assert.equal(byId("machine-state").textContent, "raw");
});

test("reportControllerSettings notifies and returns false on invalid settings", () => {
  const { module, notices } = setup();
  assert.equal(module.reportControllerSettings({ settingsRead: false, settingsError: "boom" }), false);
  assert.equal(notices.length, 1);
  assert.match(notices[0], /settingsFailure/);
  assert.equal(module.reportControllerSettings({ settings: { $30: 500, $32: 1 } }), true);
});
