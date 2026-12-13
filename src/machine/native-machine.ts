import { renderGrblJob } from "../core/document.js";
import type { DocumentInput, GrblJobSettings } from "../core/document.js";
import { GrblConnection, verifyDynamicLaserMode } from "./grbl.js";

const baudCandidates = [115200, 230400, 57600, 250000];

// One USB serial device as the native plugin lists it; manufacturer and
// product come from the device and may be missing.
export type UsbSerialPortInfo = {
  path: string;
  manufacturer?: string | null;
  product?: string | null;
  vendorId?: number;
  productId?: number;
};

// The Capacitor USB serial plugin contract (plugins/capacitor-usb-serial):
// baudRate is in bits per second, write data is UTF-8 text, and the "data"
// event carries decoded text while "error" carries a message.
export type UsbSerialPlugin = {
  list(): Promise<{ ports: UsbSerialPortInfo[] }>;
  open(options: { path: string; baudRate: number }): Promise<void>;
  update(options: { baudRate: number }): Promise<void>;
  write(options: { data: string }): Promise<void>;
  close(): Promise<void>;
  addListener(event: "data", listener: (event: { data: string }) => void): Promise<{ remove(): unknown }>;
  addListener(event: "error", listener: (event: { message: string }) => void): Promise<{ remove(): unknown }>;
};

// The slice of the Capacitor global this module reads; absent on web and
// desktop, where the plugin is not injected.
type CapacitorGlobal = {
  Capacitor?: {
    isNativePlatform?: () => boolean;
    Plugins?: { UsbSerial?: UsbSerialPlugin };
  };
};

// Request bodies mirror the desktop server JSON contract. Fields stay
// unknown until each endpoint validates them; distances and feeds are in
// millimetres and mm/min once validated.
export type NativeMachineRequestBody = {
  path?: unknown;
  baudRate?: unknown;
  safetyConfirmed?: unknown;
  confirmed?: unknown;
  document?: unknown;
  settings?: { laserPowerMode?: unknown } & Record<string, unknown>;
  slot?: unknown;
  axis?: unknown;
  distanceMm?: unknown;
  feedMmPerMinute?: unknown;
};

// Every endpoint answers with a JSON-shaped object, like the desktop server.
export type NativeMachineApi = (
  path: string,
  method?: string,
  body?: NativeMachineRequestBody
) => Promise<Record<string, unknown>>;

type NativeJobStatus = {
  state: "idle" | "running" | "complete" | "stopped" | "paused";
  completed: number;
  total: number;
  error: string | null;
};

type NativeSerialEvents = {
  data: string;
  error: Error;
  close: void;
};

export function isNativeApp(): boolean {
  return Boolean((globalThis as CapacitorGlobal).Capacitor?.isNativePlatform?.());
}

// Serial port object that GrblConnection drives, backed by the native USB serial plugin.
class NativeSerialPort {
  declare plugin: UsbSerialPlugin;
  isOpen = true;
  writeChain: Promise<void> = Promise.resolve();
  writeError: Error | null = null;
  listeners: { [Event in keyof NativeSerialEvents]: Set<(value: NativeSerialEvents[Event]) => void> } = {
    data: new Set(),
    error: new Set(),
    close: new Set()
  };
  handles: { remove(): unknown }[] = [];

  constructor(plugin: UsbSerialPlugin) {
    this.plugin = plugin;
  }

  on<Event extends keyof NativeSerialEvents>(event: Event, listener: (value: NativeSerialEvents[Event]) => void): this {
    this.listeners[event].add(listener);
    return this;
  }

  off<Event extends keyof NativeSerialEvents>(event: Event, listener: (value: NativeSerialEvents[Event]) => void): this {
    this.listeners[event].delete(listener);
    return this;
  }

  emit<Event extends keyof NativeSerialEvents>(event: Event, value: NativeSerialEvents[Event]): void {
    for (const listener of this.listeners[event]) listener(value);
  }

  async listen(): Promise<void> {
    this.handles.push(await this.plugin.addListener("data", ({ data }) => this.emit("data", data)));
    this.handles.push(await this.plugin.addListener("error", ({ message }) => this.emit("error", new Error(message))));
  }

  releaseListeners(): void {
    this.isOpen = false;
    for (const handle of this.handles.splice(0)) handle.remove();
  }

  // Writes are queued so their order matches GRBL's command stream.
  write(data: string): void {
    this.writeChain = this.writeChain
      .then(() => this.plugin.write({ data: String(data) }))
      .catch((error: unknown) => {
        this.writeError = error as Error;
        this.emit("error", error as Error);
      });
  }

  drain(callback: (error: Error | null) => void): void {
    this.writeChain.then(() => {
      const error = this.writeError;
      this.writeError = null;
      callback(error);
    });
  }

  update({ baudRate }: { baudRate: number }, callback?: (error: Error | null) => void): void {
    this.plugin.update({ baudRate }).then(() => callback?.(null), (error: unknown) => callback?.(error as Error));
  }

  close(callback?: (error: Error | null) => void): void {
    this.plugin.close().then(() => {
      this.releaseListeners();
      callback?.(null);
    }, (error: unknown) => callback?.(error as Error));
  }
}

// Routes the same JSON contract as the desktop server (server.mjs) so the editor UI works unchanged on native builds.
export function createNativeMachineApi({ plugin = (globalThis as CapacitorGlobal).Capacitor?.Plugins?.UsbSerial }: { plugin?: UsbSerialPlugin } = {}): NativeMachineApi {
  let connection: GrblConnection | null = null;
  let activeJob = false;
  let activeJog = false;
  let jobTask: Promise<void> | null = null;
  let jogTask: Promise<void> | null = null;
  let connectionCleanup: Promise<void> | null = null;
  let jobStatus: NativeJobStatus = { state: "idle", completed: 0, total: 0, error: null };

  function requirePlugin(): UsbSerialPlugin {
    if (!plugin) throw new Error("O plugin USB serial não está disponível neste aplicativo.");
    return plugin;
  }

  function createConnection(port: NativeSerialPort): GrblConnection {
    const current = new GrblConnection(port, {
      onProgress: ({ completed, total }) => {
        jobStatus = { ...jobStatus, completed, total };
      },
      onDisconnect: () => {
        if (connection !== current) return;
        connection = null;
        const task = jobTask;
        connectionCleanup = (async () => {
          if (task) await task;
          if (jogTask) await jogTask;
          await current.close();
        })().catch((error: unknown) => console.error(`Unable to release disconnected controller: ${(error as Error).message}`))
          .finally(() => { connectionCleanup = null; });
      }
    });
    return current;
  }

  async function openPort(path: string, baudRate: number): Promise<NativeSerialPort> {
    const serialPort = new NativeSerialPort(requirePlugin());
    await serialPort.listen();
    try {
      await plugin.open({ path, baudRate });
    } catch (error) {
      serialPort.releaseListeners();
      throw error;
    }
    return serialPort;
  }

  async function queryControllerSettings(currentConnection: GrblConnection): Promise<{ settings: Record<string, number>; settingsError: string | null; settingsRead?: boolean }> {
    try {
      const settings = await currentConnection.querySettings();
      if (typeof settings.$30 !== "number" || !Number.isFinite(settings.$30) || settings.$30 <= 0) {
        return { settings, settingsError: "A controladora respondeu, mas não informou um valor $30 válido." };
      }
      return { settings, settingsError: null };
    } catch (error: unknown) {
      return {
        settings: currentConnection.settings,
        settingsRead: false,
        settingsError: `Não foi possível consultar as configurações GRBL: ${(error as Error).message}`
      };
    }
  }

  async function connect(input: NativeMachineRequestBody) {
    if (connectionCleanup) await connectionCleanup;
    if (connection) throw new Error("Disconnect the current controller before connecting another");
    if (activeJob || activeJog) throw new Error("Wait for machine motion to stop before connecting");
    if (typeof input.path !== "string" || !input.path) throw new TypeError("A serial port path is required");
    const detectBaud = input.baudRate === "auto";
    const baudRate = detectBaud ? baudCandidates[0] : Number(input.baudRate);
    if (!detectBaud && (!Number.isSafeInteger(baudRate) || baudRate < 1200 || baudRate > 1000000)) {
      throw new RangeError("Baud rate must be an integer between 1200 and 1000000");
    }
    const current = createConnection(await openPort(input.path, baudRate));
    try {
      if (detectBaud) {
        const detectedBaudRate = await current.detectBaudRate(baudCandidates);
        if (!detectedBaudRate) throw new Error("Não foi possível detectar o baud. Selecione manualmente uma velocidade e tente novamente.");
        connection = current;
        const { settings, settingsError } = await queryControllerSettings(current);
        if (connection !== current) throw new Error("Serial connection closed while connecting");
        return { connected: true, path: input.path, baudRate: detectedBaudRate, autoDetected: true, settings, settingsError };
      }
      connection = current;
      const { settings, settingsError } = await queryControllerSettings(current);
      if (connection !== current) throw new Error("Serial connection closed while connecting");
      return { connected: true, path: input.path, baudRate, autoDetected: false, settings, settingsError };
    } catch (error) {
      if (connectionCleanup) await connectionCleanup;
      else if (connection !== current) await current.close();
      throw error;
    }
  }

  async function listPorts() {
    const { ports } = await requirePlugin().list();
    return { ports, warning: null };
  }

  async function startJob(input: NativeMachineRequestBody) {
    if (!connection) throw new Error("Connect to a GRBL-compatible controller first");
    if (activeJob || activeJog) throw new Error("Machine motion is already running");
    connection.assertReadyForJob();
    if (input.safetyConfirmed !== true) throw new Error("Confirm the laser safety checklist before sending a job");
    // The request body is untrusted JSON; renderGrblJob validates the document
    // and settings at runtime before any G-code is produced.
    const gcode = renderGrblJob(input.document as DocumentInput, input.settings as GrblJobSettings);
    activeJob = true;
    const jobConnection = connection;
    try {
      if ((input.settings.laserPowerMode ?? "M4") === "M4") {
        await verifyDynamicLaserMode(jobConnection);
        if (connection !== jobConnection) throw new Error("Serial connection closed while verifying laser mode");
      }
    } catch (error) {
      activeJob = false;
      throw error;
    }
    const total = gcode.trim().split(/\r?\n/).length;
    jobStatus = { state: "running", completed: 0, total, error: null };
    jobTask = jobConnection.sendJob(gcode).then(() => {
      jobStatus = { ...jobStatus, state: "complete" };
    }, (error: Error) => {
      jobStatus = { ...jobStatus, state: "stopped", error: error.message };
    }).finally(() => {
      activeJob = false;
      jobTask = null;
    });
    return { accepted: true, lines: total };
  }

  function requireConnection(message: string): GrblConnection {
    if (!connection) throw new Error(message);
    return connection;
  }

  function requireIdle(message: string): void {
    if (activeJob || activeJog) throw new Error(message);
  }

  return async function machineRequest(path: string, method = "GET", body: NativeMachineRequestBody = {}): Promise<Record<string, unknown>> {
    switch (`${method} ${path}`) {
      case "GET /api/ports":
        return listPorts();
      case "GET /api/connection-status":
        return {
          connected: Boolean(connection),
          simulated: false,
          busy: activeJob,
          jogging: activeJog,
          resetFailed: Boolean(connection?.resetFailed),
          settings: connection?.settings ?? null,
          jobStatus
        };
      case "POST /api/connect":
        return connect(body);
      case "POST /api/disconnect": {
        if (!connection) throw new Error("No controller is connected");
        if (activeJob || activeJog) throw new Error("Stop machine motion before disconnecting");
        const current = connection;
        await current.close();
        connection = null;
        return { connected: false };
      }
      case "POST /api/settings": {
        const current = requireConnection("Conecte uma controladora GRBL para consultar as configurações.");
        requireIdle("Não é possível consultar configurações durante um movimento da máquina.");
        return queryControllerSettings(current);
      }
      case "POST /api/job":
        return startJob(body);
      case "GET /api/job-status":
        if (activeJob) connection?.requestStatusReport();
        return { ...jobStatus, resetFailed: Boolean(connection?.resetFailed), position: connection?.position?.work ?? null, report: connection?.report ?? null };
      case "POST /api/job-pause":
        if (!connection || !activeJob || !jobTask) throw new Error("No machine job is running");
        connection.pauseJob();
        jobStatus = { ...jobStatus, state: "paused" };
        return { paused: true };
      case "POST /api/job-resume":
        if (!connection || !activeJob || !jobTask) throw new Error("No machine job is running");
        connection.resumeJob();
        jobStatus = { ...jobStatus, state: "running" };
        return { resumed: true };
      case "POST /api/job-stop":
        if (!connection || !activeJob || !jobTask) throw new Error("No machine job is running");
        connection.stopJob();
        return { stopRequested: true };
      case "GET /api/position":
        requireIdle("Não é possível ler a posição durante um movimento da máquina.");
        return requireConnection("Conecte uma controladora GRBL para ler a posição.").readPosition();
      case "POST /api/set-zero": {
        const current = requireConnection("Conecte uma controladora GRBL para definir o zero.");
        requireIdle("Não é possível definir o zero durante um movimento da máquina.");
        const slot = body.slot ?? 1;
        await current.setZeroHere(slot as number);
        return { zeroSet: true, slot };
      }
      case "POST /api/home": {
        const current = requireConnection("Conecte uma controladora GRBL para fazer o homing.");
        requireIdle("Não é possível fazer homing durante um movimento da máquina.");
        if (body.confirmed !== true) throw new Error("Confirme que a máquina pode se mover até os fins de curso antes do homing.");
        await current.home();
        return { homed: true };
      }
      case "POST /api/jog": {
        const current = requireConnection("Connect to a GRBL-compatible controller first");
        requireIdle("Manual movement is unavailable while machine motion is active");
        if (body.safetyConfirmed !== true) throw new Error("Confirm the machine safety checklist before manual movement");
        activeJog = true;
        jogTask = current.jog(body.axis as string, body.distanceMm as number, body.feedMmPerMinute as number);
        try {
          await jogTask;
          return { completed: true };
        } finally {
          activeJog = false;
          jogTask = null;
        }
      }
      default:
        throw new Error(`Endpoint não disponível no aplicativo: ${method} ${path}`);
    }
  };
}
