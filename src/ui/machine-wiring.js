// Machine wiring: button handlers for ports, connect/simulate/disconnect,
// controller settings/area reads, jog pad, placement options, position,
// zero, home and sending the job. Guard order, endpoints and payloads are
// exactly as composed in app.js; no movement or origin logic lives here
// beyond reading the current UI settings.
import { planGrblJob } from "../core/document.js";
import { systemOutlineFontPayload } from "./system-outline-fonts.js";
import { machineAreaFromSettings } from "../machine/grbl.js";
import { setPlaybackRapidMmPerMinute } from "./machine-preview.js";

export function createMachineWiring(ctx) {
  ctx.byId("refresh-ports").addEventListener("click", async () => {
    try {
      const { warning, count } = await ctx.refreshPorts();
      ctx.showNotice(warning ?? ctx.i18n.t(count ? "ui.machine.portsUpdated" : "ui.machine.noPorts"));
    } catch (error) {
      ctx.showNotice(error);
    }
  });
  ctx.byId("discovered-ports").addEventListener("change", (event) => {
    if (event.target.value) ctx.serialPathInput.value = event.target.value;
  });
  ctx.connectButton.addEventListener("click", async () => {
    try {
      if (!ctx.serialPathInput.value.trim()) throw new Error("Informe o caminho da porta serial.");
      const selectedBaudRate = ctx.byId("baud-rate").value;
      const result = await ctx.machineApi("/api/connect", "POST", {
        path: ctx.serialPathInput.value.trim(),
        baudRate: selectedBaudRate === "auto" ? "auto" : Number(selectedBaudRate)
      });
      ctx.machineConnected = result.connected;
      ctx.machineSimulation = false;
      ctx.machineJogPending = false;
      ctx.machineResetFailed = false;
      if (result.autoDetected) ctx.byId("baud-rate").value = String(result.baudRate);
      ctx.byId("machine-smax").value = "";
      ctx.setMachineState("ui.machine.connectedAt", () => ({ path: result.path, baud: ctx.i18n.t(result.autoDetected ? "ui.machine.baudDetected" : "ui.machine.baudSelected", { rate: result.baudRate }) }));
      ctx.reportControllerSettings(result);
      ctx.updateMachineControls();
    } catch (error) {
      ctx.setMachineState("ui.machine.connectionFailure", () => ({ error: ctx.formatError(error) }));
      ctx.showNotice(error);
    }
  });
  ctx.byId("read-machine-settings").addEventListener("click", async () => {
    try {
      const result = await ctx.machineApi("/api/settings", "POST", {});
      ctx.reportControllerSettings(result);
    } catch (error) {
      ctx.reportControllerSettings({ settingsRead: false, settingsError: ctx.formatError(error) });
    }
  });
  // $130 and $131 are the maximum travel in mm. Only the bed size changes; origin and axis direction stay user-controlled.
  ctx.byId("read-machine-area").addEventListener("click", async () => {
    try {
      const { settings, settingsError } = await ctx.machineApi("/api/settings", "POST", {});
      const area = machineAreaFromSettings(settings);
      if (!area) {
        ctx.showNotice(settingsError ?? ctx.i18n.t("ui.machine.areaInvalid"));
        return;
      }
      ctx.widthInput.value = String(area.widthMm);
      ctx.heightInput.value = String(area.heightMm);
      ctx.renderDocumentFields(true);
      ctx.showNotice(ctx.i18n.t("ui.machine.areaRead", { width: area.widthMm, height: area.heightMm }));
    } catch (error) {
      ctx.showNotice(ctx.formatError(error));
    }
  });
  ctx.simulateMachineButton.addEventListener("click", async () => {
    try {
      const result = await ctx.machineApi("/api/simulate-connect", "POST", {});
      ctx.machineConnected = result.connected;
      ctx.machineSimulation = result.simulated;
      ctx.controllerMotionSettings = null;
      ctx.controllerJogAxes = [];
      ctx.machineJogPending = false;
      ctx.machineResetFailed = false;
      ctx.setMachineState("ui.machine.simulatedConnected");
      ctx.updateMachineControls();
    } catch (error) {
      ctx.setMachineState("ui.machine.simulationFailure", () => ({ error: ctx.formatError(error) }));
      ctx.showNotice(error);
    }
  });
  ctx.disconnectButton.addEventListener("click", async () => {
    try {
      await ctx.machineApi("/api/disconnect", "POST", {});
      ctx.machineConnected = false;
      ctx.machineSimulation = false;
      ctx.machineResetFailed = false;
      ctx.machineJogPending = false;
      ctx.controllerLaserMode = null;
      ctx.controllerMotionSettings = null;
      ctx.controllerJogAxes = [];
      setPlaybackRapidMmPerMinute(null);
      ctx.setMachineState("ui.machine.disconnected");
      ctx.updateMachineControls();
    } catch (error) {
      ctx.showNotice(error);
    }
  });
  ctx.safetyCheckbox.addEventListener("change", ctx.updateMachineControls);
  ctx.byId("laser-power-mode").addEventListener("change", ctx.updateMachineControls);
  for (const button of ctx.machineJogButtons) button.addEventListener("click", async () => {
    const axis = button.dataset.jogAxis;
    const axisSettings = ctx.controllerJogAxes.find((candidate) => candidate.axis === axis);
    const feedMmPerMinute = Number(ctx.machineJogFeed.value);
    if (!axisSettings || !Number.isFinite(feedMmPerMinute) || feedMmPerMinute < 10) {
      ctx.showNotice(ctx.i18n.t("ui.machine.jogFeedMinimum"));
      return;
    }
    if (feedMmPerMinute > axisSettings.maxFeedMmPerMinute) {
      ctx.showNotice(ctx.i18n.t("ui.machine.jogFeedLimit", {
        axis,
        max: axisSettings.maxFeedMmPerMinute.toFixed(1)
      }));
      return;
    }
    const distanceMm = Number(ctx.byId("machine-jog-step").value) * ctx.machineJogDirection(button, ctx.getJogCoordinateFrame());
    ctx.machineJogPending = true;
    ctx.byId("machine-jog-status").textContent = ctx.i18n.t("ui.machine.jogMoving", {
      axis,
      distance: distanceMm.toFixed(1)
    });
    ctx.updateMachineControls();
    try {
      await ctx.machineApi("/api/jog", "POST", {
        axis,
        distanceMm,
        feedMmPerMinute,
        safetyConfirmed: ctx.safetyCheckbox.checked
      });
      ctx.byId("machine-jog-status").textContent = ctx.i18n.t("ui.machine.jogComplete", {
        axis,
        distance: distanceMm.toFixed(1)
      });
    } catch (error) {
      ctx.byId("machine-jog-status").textContent = ctx.i18n.t("ui.machine.jogUnavailable");
      ctx.showNotice(error);
    } finally {
      ctx.machineJogPending = false;
      ctx.updateMachineControls();
    }
  });
  // Placement options do not change the document, so only the markers are redrawn and the sidebar keeps its scroll.
  function refreshPlacement() {
    ctx.keepScrollPositions(() => {
      ctx.updateMachineControls();
      ctx.drawJobMarkers(ctx.currentDocument);
    });
  }
  ctx.byId("start-mode").addEventListener("change", () => {
    ctx.byId("start-anchor-field").hidden = ctx.byId("start-mode").value !== "head";
    refreshPlacement();
  });
  ctx.byId("start-anchor-field").hidden = ctx.byId("start-mode").value !== "head";
  for (const id of ["show-job-markers", "start-anchor", "work-system"]) ctx.byId(id).addEventListener("change", refreshPlacement);
  ctx.byId("read-position").addEventListener("click", async () => {
    try {
      const { position } = await ctx.machineApi("/api/position");
      const format = (value) => value === undefined || value === null ? "?" : value.toFixed(3);
      ctx.byId("machine-position").textContent = position?.work
        ? ctx.i18n.t("ui.machine.positionRead", { mx: format(position.machine?.xMm), my: format(position.machine?.yMm), wx: format(position.work.xMm), wy: format(position.work.yMm) })
        : ctx.i18n.t("ui.machine.positionMachineOnly", { mx: format(position?.machine?.xMm), my: format(position?.machine?.yMm) });
    } catch (error) {
      ctx.showNotice(error);
    }
  });
  ctx.byId("set-zero").addEventListener("click", async () => {
    try {
      const system = ctx.byId("work-system").value || "G54";
      await ctx.machineApi("/api/set-zero", "POST", { slot: Number(system.slice(1)) - 53 });
      ctx.showNotice(ctx.i18n.t("ui.machine.zeroSet", { slot: system }));
    } catch (error) {
      ctx.showNotice(error);
    }
  });
  ctx.byId("home-machine").addEventListener("click", async () => {
    try {
      if (!window.confirm(ctx.i18n.t("ui.machine.homeConfirm"))) return;
      await ctx.machineApi("/api/home", "POST", { confirmed: true });
      ctx.showNotice(ctx.i18n.t("ui.machine.homed"));
    } catch (error) {
      ctx.showNotice(error);
    }
  });
  ctx.byId("machine-smax").addEventListener("input", ctx.updateMachineControls);
  ctx.startMachineButton.addEventListener("click", async () => {
    try {
      if (ctx.missingFontElementIds.size > 0) throw new Error(ctx.i18n.t("ui.machine.missingFontBlocked", { count: ctx.missingFontElementIds.size }));
      if (!ctx.machineSimulation && !ctx.safetyCheckbox.checked) throw new Error(ctx.i18n.t("ui.machine.confirmSafety"));
      if (!ctx.machineSimulation && ctx.byId("laser-power-mode").value === "M4" && ctx.controllerLaserMode !== 1) {
        throw new Error(ctx.i18n.t(ctx.controllerLaserMode === 0 ? "ui.machine.powerModeDisabled" : "ui.machine.powerModeUnknown"));
      }
      const documentModel = ctx.readDocument();
      await ctx.prepareRasters(documentModel);
      const settings = { maxSpindleSpeed: ctx.machineMaxSpindleSpeed(ctx.machineSimulation), ...ctx.controllerJobSettings(), ...ctx.readJobPlacement() };
      const plan = planGrblJob(documentModel, settings);
      const result = await ctx.machineApi("/api/job", "POST", {
        safetyConfirmed: ctx.safetyCheckbox.checked,
        document: documentModel,
        systemFonts: systemOutlineFontPayload(documentModel.elements),
        settings
      });
      ctx.machineBusy = true;
      ctx.machineJobPaused = false;
      ctx.machineJobStopRequested = false;
      ctx.setMachineState(ctx.machineSimulation ? "ui.machine.simulationAccepted" : "ui.machine.jobAccepted", { lines: result.lines });
      ctx.showMachineSimulation(plan, documentModel, result.lines, { live: true, simulated: ctx.machineSimulation });
      ctx.updateMachineControls();
      ctx.startMachinePolling();
      await ctx.pollMachineJob();
    } catch (error) {
      if (error.code === "grbl.laserModeRequired" || error.code === "grbl.laserModeQueryFailed") {
        ctx.controllerLaserMode = null;
        ctx.updateMachineControls();
      }
      ctx.setMachineState("ui.machine.rejected", () => ({ error: ctx.formatError(error) }));
      ctx.showNotice(error);
    }
  });

  return { refreshPlacement };
}
