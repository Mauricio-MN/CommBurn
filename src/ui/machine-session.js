// Machine session: transport (server API or native USB serial plugin),
// connection restore, port discovery, job/connection polling and job
// control (pause/resume/stop). Endpoints, poll cadence and state
// transitions are exactly as composed in app.js.
import { createNativeMachineApi, isNativeApp } from "../machine/native-machine.js";
import { setPlaybackRapidMmPerMinute } from "./machine-preview.js";

export function createMachineSession(ctx) {
  // Native builds have no Node server; machine requests go to the USB serial plugin instead.
  const nativeMachineApi = isNativeApp() ? createNativeMachineApi() : null;

  async function machineApi(path, method = "GET", body) {
    if (nativeMachineApi) return nativeMachineApi(path, method, body);
    const response = await fetch(path, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined
    });
    const text = await response.text();
    let result = null;
    try {
      result = text ? JSON.parse(text) : null;
    } catch {
      result = null;
    }
    if (!response.ok) {
      const error = new Error(result?.error ?? `Machine request failed (${response.status})`);
      if (result?.code) {
        error.code = result.code;
        error.params = result.params;
      }
      throw error;
    }
    if (result === null) throw new Error(`Machine request returned no JSON (${response.status})`);
    return result;
  }

  async function restoreMachineConnection() {
    if (nativeMachineApi) {
      ctx.simulateMachineButton.hidden = true;
    }
    try {
      const state = await machineApi("/api/connection-status");
      ctx.machineConnected = state.connected;
      ctx.machineSimulation = state.simulated;
      ctx.machineBusy = state.busy;
      ctx.machineJogPending = Boolean(state.jogging);
      ctx.machineResetFailed = Boolean(state.resetFailed);
      if (ctx.machineBusy) {
        ctx.setMachineState(ctx.machineSimulation ? "ui.machine.simulationRunning" : "ui.machine.jobRunning", {
          completed: state.jobStatus.completed,
          total: state.jobStatus.total
        });
        ctx.machineJobPaused = state.jobStatus.state === "paused";
        ctx.machineJobStopRequested = false;
        startMachinePolling();
        void pollMachineJob();
      } else if (ctx.machineConnected && ctx.machineResetFailed) {
        ctx.setMachineState("ui.machine.resetFailed");
      } else if (ctx.machineConnected) {
        ctx.setMachineState(ctx.machineSimulation ? "ui.machine.simulatedConnected" : "ui.machine.connected");
        if (!ctx.machineSimulation && state.settings) ctx.applyControllerSettings(state.settings);
      }
      ctx.updateMachineControls();
      if (ctx.machineConnected && !ctx.machineSimulation && !ctx.machineBusy && !ctx.machineResetFailed) {
        try {
          const result = await machineApi("/api/settings", "POST", {});
          ctx.reportControllerSettings(result);
        } catch (error) {
          ctx.reportControllerSettings({ settingsRead: false, settingsError: ctx.formatError(error) });
        }
      }
    } catch {
      ctx.setMachineState("ui.machine.disconnectedMode");
    }
  }

  async function refreshPorts() {
    const { ports, warning } = await machineApi("/api/ports");
    const options = ctx.byId("serial-port-options");
    options.replaceChildren(...ports.map((port) => {
      const option = document.createElement("option");
      option.value = port.path;
      option.label = [port.path, port.manufacturer].filter(Boolean).join(" — ");
      return option;
    }));
    const select = ctx.byId("discovered-ports");
    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.dataset.i18n = "ui.machine.choosePort";
    placeholder.textContent = ctx.i18n.t("ui.machine.choosePort");
    select.replaceChildren(placeholder, ...ports.map((port) => {
      const option = document.createElement("option");
      option.value = port.path;
      option.textContent = [port.path, port.manufacturer].filter(Boolean).join(" — ");
      return option;
    }));
    select.value = ports.some((port) => port.path === ctx.serialPathInput.value) ? ctx.serialPathInput.value : "";
    return { warning, count: ports.length };
  }

  async function pollMachineJob() {
    if (ctx.machineJobPollInFlight) return;
    ctx.machineJobPollInFlight = true;
    try {
      const result = await machineApi("/api/job-status");
      if (ctx.machineSimulationPlan) {
        ctx.renderMachineSimulationProgress(result.completed, result.total, result.state, result.position);
      }
      const paused = result.state === "paused";
      if (paused !== ctx.machineJobPaused) {
        ctx.machineJobPaused = paused;
        ctx.updateMachineControls();
      }
      if (result.state === "running" || paused) {
        const key = paused
          ? "ui.machine.jobPaused"
          : ctx.machineJobStopRequested
            ? "ui.machine.jobStopping"
            : ctx.machineSimulation ? "ui.machine.simulationRunning" : "ui.machine.jobRunning";
        ctx.setMachineState(key, { completed: result.completed, total: result.total });
        const liveFeed = result.report?.feedMmPerMinute;
        if (Number.isFinite(liveFeed)) {
          ctx.appendMachineState("ui.machine.liveFeed", {
            feed: Math.round(liveFeed),
            override: result.report.overrides?.feedPercent ?? 100
          });
        }
        return;
      }
      clearInterval(ctx.statusPollTimer);
      ctx.statusPollTimer = undefined;
      ctx.machineBusy = false;
      ctx.machineResetFailed = Boolean(result.resetFailed);
      const stopRequested = ctx.machineJobStopRequested;
      ctx.machineJobPaused = false;
      ctx.machineJobStopRequested = false;
      if (result.state === "complete") {
          ctx.setMachineState(ctx.machineSimulation ? "ui.machine.simulationComplete" : "ui.machine.jobComplete");
        ctx.showNotice(ctx.machineSimulation
          ? ctx.i18n.t("ui.machine.simulationComplete")
          : ctx.i18n.t("ui.machine.jobComplete"));
      } else if (result.state === "stopped" && stopRequested && result.error === ctx.JOB_STOPPED_MESSAGE) {
        ctx.setMachineState("ui.machine.jobStopped");
        ctx.showNotice(ctx.i18n.t("ui.machine.jobStopped"));
      } else if (result.state === "stopped") {
        ctx.setMachineState("ui.machine.sendInterrupted", () => ({ error: ctx.formatError(new Error(result.error)) }));
        if (ctx.machineResetFailed) ctx.appendMachineState("ui.machine.resetFailed");
        ctx.showNotice(ctx.machineState.textContent);
      } else {
        ctx.setMachineState("ui.machine.connected");
      }
      ctx.updateMachineControls();
    } catch (error) {
      ctx.setMachineState("ui.machine.controllerFailure", () => ({ error: ctx.formatError(error) }));
    } finally {
      ctx.machineJobPollInFlight = false;
    }
  }

  let connectionPollInFlight = false;
  async function pollMachineConnection() {
    if (!ctx.machineConnected || connectionPollInFlight) return;
    connectionPollInFlight = true;
    try {
      const state = await machineApi("/api/connection-status");
      if (!state.connected && ctx.machineConnected) {
        ctx.machineConnected = false;
        ctx.machineSimulation = false;
        ctx.machineResetFailed = false;
        ctx.machineJogPending = false;
        ctx.controllerJogAxes = [];
        ctx.controllerLaserMode = null;
        ctx.controllerMotionSettings = null;
        setPlaybackRapidMmPerMinute(null);
        ctx.setMachineState("ui.machine.disconnected");
        ctx.showNotice(ctx.i18n.t("ui.machine.disconnected"));
        ctx.updateMachineControls();
      }
    } catch (error) {
      ctx.setMachineState("ui.machine.controllerFailure", () => ({ error: ctx.formatError(error) }));
    } finally {
      connectionPollInFlight = false;
    }
  }

  function startMachinePolling() {
    clearInterval(ctx.statusPollTimer);
    ctx.statusPollTimer = setInterval(pollMachineJob, ctx.MACHINE_POLL_INTERVAL_MS);
  }

  async function controlMachineJob(action) {
    try {
      await machineApi(`/api/job-${action}`, "POST", {});
      if (action === "pause") {
        ctx.machineJobPaused = true;
        ctx.showNotice(ctx.i18n.t("ui.machine.pauseWarning"));
      } else if (action === "resume") {
        ctx.machineJobPaused = false;
      } else {
        ctx.machineJobStopRequested = true;
      }
      ctx.updateMachineControls();
      await pollMachineJob();
    } catch (error) {
      ctx.showNotice(error);
    }
  }

  for (const button of ctx.machineJobControlButtons) {
    button.addEventListener("click", () => controlMachineJob(button.dataset.machineJobControl));
  }


  return { machineApi, restoreMachineConnection, refreshPorts, pollMachineJob, pollMachineConnection, startMachinePolling, controlMachineJob };
}
