// Machine controls: jog pad direction/labels, the machine state line,
// enable/disable guards for every machine control and controller settings
// ($30/$32, motion limits, jog axes). Movement and origin semantics are
// exactly as composed in app.js; this module only presents and guards.
import { machineFrame } from "../core/document.js";
import { availableJogAxes } from "../machine/grbl.js";
import { usableMotionSettings } from "../machine/job-time.js";
import { setPlaybackRapidMmPerMinute } from "./machine-preview.js";

export function createMachineControls(ctx) {
  function getJogCoordinateFrame() {
    return machineFrame({
      widthMm: ctx.currentDocument.widthMm,
      heightMm: ctx.currentDocument.heightMm,
      origin: ctx.readOrigin()
    });
  }

  function machineJogDirection(button, frame) {
    const padDirection = ctx.MACHINE_JOG_PAD_DIRECTIONS[button.dataset.jogScreenDirection];
    if (!padDirection) return Number(button.dataset.jogDirection);
    const axisDirection = padDirection.axis === "X" ? frame.xDirection : frame.yDirection;
    return padDirection.multiplier * axisDirection;
  }

  function updateJogDirectionLabels() {
    const frame = getJogCoordinateFrame();
    for (const button of ctx.machineJogButtons) {
      const padDirection = ctx.MACHINE_JOG_PAD_DIRECTIONS[button.dataset.jogScreenDirection];
      if (!padDirection) continue;
      const direction = machineJogDirection(button, frame);
      const sign = direction > 0 ? "+" : "−";
      const label = ctx.i18n.t(`ui.machine.${padDirection.label}`, { sign });
      button.textContent = `${padDirection.arrow}${padDirection.axis}${sign}`;
      button.setAttribute("aria-label", label);
      button.title = label;
    }
  }

  function renderMachineState() {
    ctx.machineState.textContent = ctx.machineStateParts.map((renderPart) => renderPart()).join("");
  }

  function setMachineState(key, values = {}) {
    ctx.machineStateParts = [() => ctx.i18n.t(key, typeof values === "function" ? values() : values)];
    renderMachineState();
  }

  function setMachineStateText(text) {
    ctx.machineStateParts = [() => text];
    renderMachineState();
  }

  function appendMachineState(key, values = {}) {
    ctx.machineStateParts.push(() => ` ${ctx.i18n.t(key, typeof values === "function" ? values() : values)}`);
    renderMachineState();
  }

  function updateMachineControls() {
    updateJogDirectionLabels();
    const maxSpindleSpeed = Number(ctx.byId("machine-smax").value);
    const enabledLayers = ctx.currentDocument.layers.filter((layer) => layer.enabled);
    const settingsAreValid = (ctx.machineSimulation || (Number.isFinite(maxSpindleSpeed) && maxSpindleSpeed > 0))
      && enabledLayers.length > 0;
    ctx.connectButton.disabled = ctx.machineConnected;
    ctx.simulateMachineButton.disabled = ctx.machineConnected;
    ctx.disconnectButton.disabled = !ctx.machineConnected || ctx.machineBusy || ctx.machineJogPending;
    ctx.serialPathInput.disabled = ctx.machineConnected;
    ctx.byId("discovered-ports").disabled = ctx.machineConnected;
    ctx.byId("baud-rate").disabled = ctx.machineConnected;
    ctx.byId("read-machine-settings").disabled = !ctx.machineConnected || ctx.machineSimulation || ctx.machineBusy || ctx.machineJogPending;
    ctx.byId("read-machine-area").disabled = !ctx.machineConnected || ctx.machineSimulation || ctx.machineBusy || ctx.machineJogPending;
    ctx.byId("machine-safety-check").hidden = ctx.machineSimulation;
    const fontBlocked = ctx.missingFontElementIds.size > 0;
    const dynamicPower = ctx.byId("laser-power-mode").value === "M4";
    const dynamicBlocked = dynamicPower && ctx.machineConnected && !ctx.machineSimulation && ctx.controllerLaserMode !== 1;
    const powerStatus = !dynamicPower ? "ui.machine.powerModeConstantHelp"
      : ctx.machineSimulation ? "ui.machine.powerModeSimulated"
        : !ctx.machineConnected ? "ui.machine.powerModeOffline"
          : ctx.controllerLaserMode === 1 ? "ui.machine.powerModeReady"
            : ctx.controllerLaserMode === 0 ? "ui.machine.powerModeDisabled" : "ui.machine.powerModeUnknown";
    ctx.byId("laser-power-mode-status").textContent = ctx.i18n.t(powerStatus);
    ctx.byId("machine-power-mode-status").textContent = ctx.i18n.t(powerStatus);
    ctx.byId("laser-power-mode").disabled = ctx.machineBusy;
    ctx.byId("missing-font-status").hidden = !fontBlocked;
    ctx.byId("missing-font-status").textContent = fontBlocked ? ctx.i18n.t("ui.machine.missingFontBlocked", { count: ctx.missingFontElementIds.size }) : "";
    ctx.simulateMachineButton.disabled ||= fontBlocked;
    ctx.startMachineButton.disabled = !ctx.machineConnected || (!ctx.machineSimulation && !ctx.safetyCheckbox.checked) || !settingsAreValid || ctx.machineBusy || ctx.machineResetFailed || fontBlocked || dynamicBlocked;
    ctx.startMachineButton.textContent = ctx.i18n.t(ctx.machineSimulation ? "ui.machine.simulateJob" : "ui.machine.sendJob");
    const jobActive = ctx.machineConnected && ctx.machineBusy;
    const stopping = ctx.machineJobStopRequested;
    const jobEnabled = {
      pause: jobActive && !stopping && !ctx.machineJobPaused,
      resume: jobActive && !stopping && ctx.machineJobPaused,
      stop: jobActive && !stopping
    };
    for (const button of ctx.machineJobControlButtons) button.disabled = !jobEnabled[button.dataset.machineJobControl];
    ctx.byId("preview-machine-job").disabled = ctx.machineBusy && !ctx.machineSimulationLive;
    ctx.byId("preview-machine-job").textContent = ctx.i18n.t(ctx.machineBusy && ctx.machineSimulationLive ? "ui.machine.returnToJob" : "ui.machine.preview");
    for (const id of ["read-position", "set-zero", "home-machine"]) {
      ctx.byId(id).disabled = !ctx.machineConnected || ctx.machineBusy || ctx.machineJogPending;
    }
    const jogAxes = new Set(ctx.controllerJogAxes.map(({ axis }) => axis));
    const canJog = ctx.machineConnected && !ctx.machineSimulation && !ctx.machineBusy && !ctx.machineJogPending && !ctx.machineResetFailed && ctx.safetyCheckbox.checked;
    ctx.byId("machine-jog-panel").hidden = !ctx.machineConnected || ctx.machineSimulation;
    ctx.byId("machine-jog-axes-unavailable").hidden = jogAxes.size > 0;
    ctx.byId("machine-jog-settings").hidden = jogAxes.size === 0;
    ctx.byId("machine-jog-layout").hidden = jogAxes.size === 0;
    ctx.byId("machine-jog-step").disabled = jogAxes.size === 0 || !ctx.machineConnected || ctx.machineSimulation || ctx.machineBusy || ctx.machineJogPending;
    ctx.byId("machine-jog-pad").hidden = !jogAxes.has("X") && !jogAxes.has("Y");
    ctx.byId("machine-jog-z").hidden = !jogAxes.has("Z");
    ctx.machineJogFeed.disabled = !ctx.machineConnected || ctx.machineSimulation || ctx.machineBusy || ctx.machineJogPending || jogAxes.size === 0;
    for (const button of ctx.machineJogButtons) {
      button.hidden = !jogAxes.has(button.dataset.jogAxis);
      button.disabled = !canJog || button.hidden;
    }
  }

  function controllerJobSettings() {
    return { laserPowerMode: ctx.byId("laser-power-mode").value };
  }

  function applyControllerSettings(settings) {
    const maxSpindleSpeed = settings?.$30;
    ctx.controllerLaserMode = settings?.$32 === 0 || settings?.$32 === 1 ? settings.$32 : null;
    ctx.controllerMotionSettings = usableMotionSettings(settings) ? settings : null;
    ctx.controllerJogAxes = availableJogAxes(settings);
    const rapidLimits = [settings?.$110, settings?.$111].filter((value) => typeof value === "number" && value > 0);
    setPlaybackRapidMmPerMinute(rapidLimits.length === 2 ? Math.min(...rapidLimits) : null);
    if (typeof maxSpindleSpeed !== "number" || !Number.isFinite(maxSpindleSpeed) || maxSpindleSpeed <= 0) return false;
    ctx.byId("machine-smax").value = String(maxSpindleSpeed);
    return true;
  }

  function reportControllerSettings(result) {
    const valid = applyControllerSettings(result.settingsRead === false ? null : result.settings);
    if (valid) {
      appendMachineState("ui.machine.settingsRead", { value: result.settings.$30 });
      updateMachineControls();
      return true;
    }
    const details = result.settingsError ?? ctx.i18n.t("ui.machine.settingsInvalid");
    const message = ctx.i18n.t("ui.machine.settingsFailure", { details });
      appendMachineState("ui.machine.settingsFailure", () => ({
        details: result.settingsError ?? ctx.i18n.t("ui.machine.settingsInvalid")
      }));
    ctx.showNotice(message);
    updateMachineControls();
    return false;
  }

  return { getJogCoordinateFrame, machineJogDirection, updateJogDirectionLabels, renderMachineState, setMachineState, setMachineStateText, appendMachineState, updateMachineControls, controllerJobSettings, applyControllerSettings, reportControllerSettings };
}
