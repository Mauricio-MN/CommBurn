import assert from "node:assert/strict";
import test from "node:test";
import { createDocument } from "../src/core/document.js";
import { createMachineWiring } from "../src/ui/machine-wiring.js";

// Characterization of the machine wiring extracted from app.js: button
// handlers for connect/simulate/disconnect, jog guards, position/zero/home
// and job sending. Endpoints, payloads and guard order are asserted as-is.

function setup(overrides = {}) {
  const elements = new Map();
  const byId = (id) => {
    if (!elements.has(id)) {
      elements.set(id, {
        id, value: "", hidden: false, checked: false, textContent: "", dataset: {},
        handlers: {},
        addEventListener(type, handler) { this.handlers[type] = handler; }
      });
    }
    return elements.get(id);
  };
  const jogButton = byId("jog-right");
  jogButton.dataset = { jogAxis: "X", jogScreenDirection: "right" };
  const state = {
    currentDocument: createDocument({
      widthMm: 100, heightMm: 80,
      elements: [{ id: "r", type: "rect", xMm: 30, yMm: 20, widthMm: 10, heightMm: 6 }]
    }),
    machineConnected: false,
    machineSimulation: false,
    machineBusy: false,
    machineJogPending: false,
    machineResetFailed: false,
    machineJobPaused: false,
    machineJobStopRequested: false,
    controllerLaserMode: null,
    controllerMotionSettings: null,
    controllerJogAxes: [{ axis: "X", travelMm: 300, maxFeedMmPerMinute: 3000 }],
    missingFontElementIds: new Set(),
    ...overrides
  };
  const calls = [];
  const notices = [];
  const stateLine = [];
  const responses = overrides.responses ?? {};
  const ctx = {
    byId,
    i18n: { t: (key, values) => values && Object.keys(values).length ? `${key}:${JSON.stringify(values)}` : key },
    serialPathInput: byId("serial-path"),
    connectButton: byId("connect-machine"),
    simulateMachineButton: byId("simulate-machine"),
    disconnectButton: byId("disconnect-machine"),
    safetyCheckbox: byId("safety-confirmed"),
    machineJogButtons: [jogButton],
    machineJogFeed: byId("machine-jog-feed"),
    startMachineButton: byId("start-machine-job"),
    widthInput: byId("width"),
    heightInput: byId("height"),
    machineApi: async (path, method, body) => {
      calls.push({ path, method, body });
      const response = responses[path];
      if (response instanceof Error) throw response;
      return response ?? {};
    },
    refreshPorts: async () => ({ warning: null, count: 1 }),
    reportControllerSettings: () => true,
    updateMachineControls() {},
    setMachineState: (key, values) => stateLine.push([key, typeof values === "function" ? values() : values]),
    showNotice: (message) => notices.push(message),
    formatError: (error) => String(error?.message ?? error),
    renderDocumentFields() {},
    keepScrollPositions: (action) => action(),
    drawJobMarkers() {},
    getJogCoordinateFrame: () => ({ xDirection: 1, yDirection: -1 }),
    machineJogDirection: () => 1,
    readDocument: () => state.currentDocument,
    prepareRasters: async () => ({}),
    machineMaxSpindleSpeed: () => 1000,
    controllerJobSettings: () => ({ laserPowerMode: byId("laser-power-mode").value }),
    readJobPlacement: () => ({ rasters: {} }),
    showMachineSimulation() {},
    startMachinePolling() {},
    pollMachineJob: async () => {}
  };
  for (const name of Object.keys(state)) {
    if (name === "responses") continue;
    Object.defineProperty(ctx, name, {
      get() { return state[name]; },
      set(value) { state[name] = value; }
    });
  }
  byId("laser-power-mode").value = "M3";
  byId("start-mode").value = "absolute";
  byId("machine-jog-feed").value = "1000";
  byId("machine-jog-step").value = "10";
  createMachineWiring(ctx);
  return { state, byId, jogButton, calls, notices, stateLine };
}

test("connect requires a serial path and sends trimmed path with baud", async () => {
  const empty = setup();
  await empty.byId("connect-machine").handlers.click();
  assert.deepEqual(empty.calls, []);
  assert.equal(empty.stateLine.at(-1)[0], "ui.machine.connectionFailure");

  const ok = setup({ responses: { "/api/connect": { connected: true, path: "/dev/ttyUSB0", baudRate: 115200, autoDetected: true } } });
  ok.byId("serial-path").value = "  /dev/ttyUSB0  ";
  ok.byId("baud-rate").value = "auto";
  await ok.byId("connect-machine").handlers.click();
  assert.deepEqual(ok.calls, [{ path: "/api/connect", method: "POST", body: { path: "/dev/ttyUSB0", baudRate: "auto" } }]);
  assert.equal(ok.state.machineConnected, true);
  assert.equal(ok.state.machineSimulation, false);
  assert.equal(ok.byId("baud-rate").value, "115200");
  assert.equal(ok.byId("machine-smax").value, "");
});

test("simulate and disconnect reset controller state", async () => {
  const sim = setup({ responses: { "/api/simulate-connect": { connected: true, simulated: true } } });
  await sim.byId("simulate-machine").handlers.click();
  assert.equal(sim.state.machineConnected, true);
  assert.equal(sim.state.machineSimulation, true);
  assert.deepEqual(sim.state.controllerJogAxes, []);

  const dis = setup({ machineConnected: true, controllerLaserMode: 1 });
  await dis.byId("disconnect-machine").handlers.click();
  assert.deepEqual(dis.calls.map(({ path }) => path), ["/api/disconnect"]);
  assert.equal(dis.state.machineConnected, false);
  assert.equal(dis.state.controllerLaserMode, null);
  assert.deepEqual(dis.state.controllerJogAxes, []);
});

test("jog guards feed minimum and axis limit before sending", async () => {
  const low = setup();
  low.byId("machine-jog-feed").value = "5";
  await low.jogButton.handlers.click();
  assert.deepEqual(low.calls, []);
  assert.deepEqual(low.notices, ["ui.machine.jogFeedMinimum"]);

  const high = setup();
  high.byId("machine-jog-feed").value = "4000";
  await high.jogButton.handlers.click();
  assert.deepEqual(high.calls, []);
  assert.match(high.notices[0], /jogFeedLimit/);

  const ok = setup({ responses: { "/api/jog": {} } });
  ok.byId("safety-confirmed").checked = true;
  await ok.jogButton.handlers.click();
  assert.deepEqual(ok.calls, [{
    path: "/api/jog", method: "POST",
    body: { axis: "X", distanceMm: 10, feedMmPerMinute: 1000, safetyConfirmed: true }
  }]);
  assert.equal(ok.state.machineJogPending, false);
  assert.match(ok.byId("machine-jog-status").textContent, /jogComplete/);
});

test("read position formats machine and work coordinates", async () => {
  const { byId } = setup({
    responses: { "/api/position": { position: { machine: { xMm: 1.23456, yMm: 2 }, work: { xMm: 3, yMm: 4.5 } } } }
  });
  await byId("read-position").handlers.click();
  assert.match(byId("machine-position").textContent, /positionRead:.*"mx":"1\.235".*"wy":"4\.500"/);
});

test("set zero maps the work system to its slot, defaulting to G54", async () => {
  const chosen = setup();
  chosen.byId("work-system").value = "G56";
  await chosen.byId("set-zero").handlers.click();
  assert.deepEqual(chosen.calls, [{ path: "/api/set-zero", method: "POST", body: { slot: 3 } }]);
  const fallback = setup();
  fallback.byId("work-system").value = "";
  await fallback.byId("set-zero").handlers.click();
  assert.deepEqual(fallback.calls, [{ path: "/api/set-zero", method: "POST", body: { slot: 1 } }]);
});

test("home asks for confirmation before sending", async () => {
  const declined = setup();
  globalThis.window = { confirm: () => false };
  try {
    await declined.byId("home-machine").handlers.click();
    assert.deepEqual(declined.calls, []);
    globalThis.window = { confirm: () => true };
    const accepted = setup();
    await accepted.byId("home-machine").handlers.click();
    assert.deepEqual(accepted.calls, [{ path: "/api/home", method: "POST", body: { confirmed: true } }]);
  } finally {
    delete globalThis.window;
  }
});

test("start job guards safety and M4 laser mode before sending", async () => {
  const unsafe = setup({ machineConnected: true });
  await unsafe.byId("start-machine-job").handlers.click();
  assert.deepEqual(unsafe.calls, []);
  assert.equal(unsafe.stateLine.at(-1)[0], "ui.machine.rejected");

  const dynamic = setup({ machineConnected: true, controllerLaserMode: 0 });
  dynamic.byId("safety-confirmed").checked = true;
  dynamic.byId("laser-power-mode").value = "M4";
  await dynamic.byId("start-machine-job").handlers.click();
  assert.deepEqual(dynamic.calls, []);
  assert.match(dynamic.notices.at(-1).message, /powerModeDisabled/);
});

test("start job sends document and settings, then marks busy", async () => {
  const ok = setup({ machineConnected: true, responses: { "/api/job": { lines: 42 } } });
  ok.byId("safety-confirmed").checked = true;
  await ok.byId("start-machine-job").handlers.click();
  assert.equal(ok.calls.length, 1);
  assert.equal(ok.calls[0].path, "/api/job");
  assert.equal(ok.calls[0].body.safetyConfirmed, true);
  assert.equal(ok.calls[0].body.settings.maxSpindleSpeed, 1000);
  assert.equal(ok.state.machineBusy, true);
  assert.deepEqual(ok.stateLine.at(-1), ["ui.machine.jobAccepted", { lines: 42 }]);
});

test("read machine area only changes bed size from $130/$131", async () => {
  const ok = setup({ responses: { "/api/settings": { settings: { $130: 300, $131: 200 } } } });
  await ok.byId("read-machine-area").handlers.click();
  assert.equal(ok.byId("width").value, "300");
  assert.equal(ok.byId("height").value, "200");
  const invalid = setup({ responses: { "/api/settings": { settings: {}, settingsError: "nope" } } });
  await invalid.byId("read-machine-area").handlers.click();
  assert.deepEqual(invalid.notices, ["nope"]);
});
