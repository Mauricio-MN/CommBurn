import assert from "node:assert/strict";
import test from "node:test";
import { createMachineSession } from "../src/ui/machine-session.js";

// Characterization of the machine session extracted from app.js: API calls,
// connection restore, job/connection polling transitions and job control.
// Behaviour asserted is the current behaviour, including exact endpoints.

function setup(responses = {}) {
  const elements = new Map();
  const byId = (id) => {
    if (!elements.has(id)) {
      elements.set(id, {
        id, value: "", hidden: false, textContent: "", children: [],
        replaceChildren(...children) { this.children = children; }
      });
    }
    return elements.get(id);
  };
  const state = {
    machineConnected: false,
    machineSimulation: false,
    machineBusy: false,
    machineJogPending: false,
    machineResetFailed: false,
    machineJobPaused: false,
    machineJobStopRequested: false,
    machineJobPollInFlight: false,
    machineSimulationPlan: null,
    statusPollTimer: undefined,
    controllerJogAxes: [],
    controllerLaserMode: null,
    controllerMotionSettings: null
  };
  const calls = [];
  const notices = [];
  const stateLine = [];
  globalThis.fetch = async (path, options) => {
    calls.push({ path, method: options?.method ?? "GET", body: options?.body ? JSON.parse(options.body) : undefined });
    const response = responses[path];
    if (response instanceof Error) throw response;
    const { status = 200, payload = {} } = response ?? {};
    return { ok: status < 400, status, text: async () => payload === null ? "" : JSON.stringify(payload) };
  };
  globalThis.document = {
    createElement: () => ({ value: "", label: "", textContent: "", dataset: {} })
  };
  const ctx = {
    byId,
    i18n: { t: (key, values) => values && Object.keys(values).length ? `${key}:${JSON.stringify(values)}` : key },
    simulateMachineButton: byId("simulate-machine"),
    serialPathInput: byId("serial-path"),
    machineState: byId("machine-state"),
    machineJobControlButtons: [],
    MACHINE_POLL_INTERVAL_MS: 100,
    JOB_STOPPED_MESSAGE: "Job stopped; controller was reset",
    setMachineState: (key, values) => stateLine.push([key, typeof values === "function" ? values() : values]),
    appendMachineState: (key, values) => stateLine.push([`+${key}`, typeof values === "function" ? values() : values]),
    updateMachineControls() {},
    applyControllerSettings: () => true,
    reportControllerSettings: () => true,
    renderMachineSimulationProgress() {},
    showNotice: (message) => notices.push(message),
    formatError: (error) => String(error?.message ?? error)
  };
  for (const name of Object.keys(state)) {
    Object.defineProperty(ctx, name, {
      get() { return state[name]; },
      set(value) { state[name] = value; }
    });
  }
  return { module: createMachineSession(ctx), state, byId, calls, notices, stateLine };
}

function teardown() {
  delete globalThis.fetch;
  delete globalThis.document;
}

test("machineApi posts JSON and surfaces coded errors", async () => {
  const ok = setup({ "/api/connect": { payload: { connected: true } } });
  try {
    assert.deepEqual(await ok.module.machineApi("/api/connect", "POST", { path: "/dev/ttyUSB0" }), { connected: true });
    assert.deepEqual(ok.calls, [{ path: "/api/connect", method: "POST", body: { path: "/dev/ttyUSB0" } }]);
  } finally { teardown(); }
  const coded = setup({ "/api/job": { status: 409, payload: { error: "no laser mode", code: "grbl.laserModeRequired", params: {} } } });
  try {
    await assert.rejects(() => coded.module.machineApi("/api/job", "POST", {}), (error) => error.code === "grbl.laserModeRequired");
  } finally { teardown(); }
  const empty = setup({ "/api/ports": { payload: null } });
  try {
    await assert.rejects(() => empty.module.machineApi("/api/ports"), /no JSON/);
  } finally { teardown(); }
});

test("restoreMachineConnection resumes polling a busy job", async () => {
  const { module, state, calls } = setup({
    "/api/connection-status": { payload: { connected: true, simulated: false, busy: true, jogging: false, resetFailed: false, jobStatus: { completed: 3, total: 10, state: "paused" } } },
    "/api/job-status": { payload: { state: "paused", completed: 3, total: 10 } }
  });
  try {
    await module.restoreMachineConnection();
    assert.equal(state.machineConnected, true);
    assert.equal(state.machineBusy, true);
    assert.equal(state.machineJobPaused, true);
    assert.notEqual(state.statusPollTimer, undefined);
    assert.deepEqual(calls.map(({ path }) => path), ["/api/connection-status", "/api/job-status"]);
    clearInterval(state.statusPollTimer);
  } finally { teardown(); }
});

test("restoreMachineConnection falls back to disconnected mode on failure", async () => {
  const { module, stateLine } = setup({ "/api/connection-status": new Error("down") });
  try {
    await module.restoreMachineConnection();
    assert.deepEqual(stateLine.at(-1), ["ui.machine.disconnectedMode", undefined]);
  } finally { teardown(); }
});

test("refreshPorts fills datalist and select, keeping the typed path", async () => {
  const { module, byId } = setup({
    "/api/ports": { payload: { ports: [{ path: "/dev/ttyUSB0", manufacturer: "FTDI" }, { path: "/dev/ttyACM0" }], warning: null } }
  });
  try {
    byId("serial-path").value = "/dev/ttyACM0";
    assert.deepEqual(await module.refreshPorts(), { warning: null, count: 2 });
    assert.equal(byId("serial-port-options").children.length, 2);
    assert.equal(byId("discovered-ports").children.length, 3);
    assert.equal(byId("discovered-ports").value, "/dev/ttyACM0");
  } finally { teardown(); }
});

test("pollMachineJob completes, clears busy and notifies", async () => {
  const { module, state, notices, stateLine } = setup({
    "/api/job-status": { payload: { state: "complete", completed: 10, total: 10 } }
  });
  try {
    state.machineBusy = true;
    state.statusPollTimer = setInterval(() => {}, 1000);
    await module.pollMachineJob();
    assert.equal(state.machineBusy, false);
    assert.equal(state.statusPollTimer, undefined);
    assert.deepEqual(stateLine.at(-1), ["ui.machine.jobComplete", undefined]);
    assert.deepEqual(notices, ["ui.machine.jobComplete"]);
  } finally { teardown(); }
});

test("pollMachineJob distinguishes requested stop from interruption", async () => {
  const stopped = setup({
    "/api/job-status": { payload: { state: "stopped", completed: 1, total: 10, error: "Job stopped; controller was reset" } }
  });
  try {
    stopped.state.machineBusy = true;
    stopped.state.machineJobStopRequested = true;
    await stopped.module.pollMachineJob();
    assert.deepEqual(stopped.stateLine.at(-1), ["ui.machine.jobStopped", undefined]);
    assert.equal(stopped.state.machineJobStopRequested, false);
  } finally { teardown(); }
  const interrupted = setup({
    "/api/job-status": { payload: { state: "stopped", completed: 1, total: 10, error: "alarm", resetFailed: true } }
  });
  try {
    interrupted.state.machineBusy = true;
    await interrupted.module.pollMachineJob();
    assert.equal(interrupted.state.machineResetFailed, true);
    assert.ok(interrupted.stateLine.some(([key]) => key === "ui.machine.sendInterrupted"));
    assert.ok(interrupted.stateLine.some(([key]) => key === "+ui.machine.resetFailed"));
  } finally { teardown(); }
});

test("pollMachineJob reports running progress with live feed", async () => {
  const { module, state, stateLine } = setup({
    "/api/job-status": { payload: { state: "running", completed: 4, total: 10, report: { feedMmPerMinute: 1234.6, overrides: { feedPercent: 90 } } } }
  });
  try {
    state.machineBusy = true;
    await module.pollMachineJob();
    assert.equal(state.machineBusy, true);
    assert.deepEqual(stateLine.at(-2), ["ui.machine.jobRunning", { completed: 4, total: 10 }]);
    assert.deepEqual(stateLine.at(-1), ["+ui.machine.liveFeed", { feed: 1235, override: 90 }]);
  } finally { teardown(); }
});

test("pollMachineConnection resets controller state when the link drops", async () => {
  const { module, state, notices } = setup({
    "/api/connection-status": { payload: { connected: false } }
  });
  try {
    state.machineConnected = true;
    state.controllerLaserMode = 1;
    state.controllerJogAxes = [{ axis: "X" }];
    await module.pollMachineConnection();
    assert.equal(state.machineConnected, false);
    assert.equal(state.controllerLaserMode, null);
    assert.deepEqual(state.controllerJogAxes, []);
    assert.deepEqual(notices, ["ui.machine.disconnected"]);
  } finally { teardown(); }
});

test("controlMachineJob pauses with the feed-hold warning and polls", async () => {
  const { module, state, calls, notices } = setup({
    "/api/job-pause": { payload: {} },
    "/api/job-status": { payload: { state: "paused", completed: 2, total: 10 } }
  });
  try {
    state.machineBusy = true;
    await module.controlMachineJob("pause");
    assert.equal(state.machineJobPaused, true);
    assert.deepEqual(calls.map(({ path }) => path), ["/api/job-pause", "/api/job-status"]);
    assert.deepEqual(notices, ["ui.machine.pauseWarning"]);
  } finally { teardown(); }
});
