import { CommBurnError } from "../core/i18n.js";
export const jobStoppedMessage = "Job stopped; controller was reset";
export async function verifyDynamicLaserMode(connection) {
    let settings;
    try {
        settings = await connection.querySettings();
    }
    catch (error) {
        throw new CommBurnError("grbl.laserModeQueryFailed", { details: error.message }, { message: `Could not verify GRBL $32: ${error.message}`, cause: error });
    }
    if (settings.$32 !== 1) {
        throw new CommBurnError("grbl.laserModeRequired", {}, { message: "Dynamic power requires a controller reporting $32=1." });
    }
}
// GRBL 1.1 separates status fields with "|" and GRBL 0.9 with ","; both start with "<State".
const statusPattern = /^<(Idle|Run|Jog|Hold(?::\d+)?|Alarm(?::\d+)?|Door(?::\d+)?|Check|Home|Sleep|Tool|Queue)(?=[|,>])/i;
const settingPattern = /^\$(\d+)=([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)$/i;
export function parseStatusState(response) {
    return statusPattern.exec(response)?.[1] ?? null;
}
export function parseSettingLine(response) {
    const setting = settingPattern.exec(response);
    if (!setting)
        return null;
    const value = Number(setting[2]);
    return Number.isFinite(value) ? [Number(setting[1]), value] : null;
}
// $130 and $131 are the maximum travel of X and Y in mm. Both must be positive to describe the bed.
export function machineAreaFromSettings(settings) {
    const isPositive = (value) => typeof value === "number" && Number.isFinite(value) && value > 0;
    const widthMm = settings?.$130;
    const heightMm = settings?.$131;
    return isPositive(widthMm) && isPositive(heightMm) ? { widthMm, heightMm } : null;
}
const JOG_AXIS_SETTINGS = Object.freeze([
    { axis: "X", travelSetting: "$130", rateSetting: "$110" },
    { axis: "Y", travelSetting: "$131", rateSetting: "$111" },
    { axis: "Z", travelSetting: "$132", rateSetting: "$112" }
]);
export function availableJogAxes(settings) {
    return JOG_AXIS_SETTINGS.flatMap(({ axis, travelSetting, rateSetting }) => {
        const travelMm = settings?.[travelSetting];
        const maxFeedMmPerMinute = settings?.[rateSetting];
        return Number.isFinite(travelMm) && travelMm > 0
            && Number.isFinite(maxFeedMmPerMinute) && maxFeedMmPerMinute > 0
            ? [{ axis, travelMm, maxFeedMmPerMinute }]
            : [];
    });
}
function watchdogIntervalMs(timeoutMs) {
    return Math.min(250, Math.max(5, Math.floor(timeoutMs / 4)));
}
export class GrblConnection {
    constructor(serialPort, { acknowledgementTimeoutMs = 10000, onProgress = () => { }, onDisconnect = () => { } } = {}) {
        this.serialPort = serialPort;
        this.acknowledgementTimeoutMs = acknowledgementTimeoutMs;
        this.onProgress = onProgress;
        this.buffer = "";
        this.pending = null;
        this.busy = false;
        this.jogging = false;
        this.paused = false;
        this.resumeWaiter = null;
        this.cancelRequested = false;
        this.status = null;
        this.programEnded = false;
        this.statusWaiter = null;
        this.grblSettings = new Map();
        this.reportUnits = null;
        this.serialError = null;
        this.resetFailed = false;
        this.closing = false;
        this.onDisconnect = onDisconnect;
        this.handleData = (data) => this.receive(data);
        this.handleError = (error) => {
            this.serialError = error;
            this.rejectPending(error);
            this.statusWaiter?.reject(error);
            this.wakeJob();
            this.onDisconnect(error);
        };
        this.handleClose = () => {
            if (!this.closing && !this.serialError)
                this.handleError(new Error("Serial connection closed"));
        };
        serialPort.on("data", this.handleData);
        serialPort.on("error", this.handleError);
        serialPort.on("close", this.handleClose);
    }
    receive(data) {
        this.buffer += data.toString("utf8");
        const lines = this.buffer.split(/\r?\n/);
        this.buffer = lines.pop() ?? "";
        for (const line of lines) {
            const response = line.trim();
            if (!response)
                continue;
            const state = parseStatusState(response);
            if (state) {
                this.status = state;
                this.updatePosition(response);
                this.updateReport(response);
                if (this.pending) {
                    const now = Date.now();
                    this.pending.lastProgressAt = now;
                    if (/^Alarm/i.test(state))
                        this.pending.reject(new Error(`Controller entered ${state} state`));
                    else if (/^(Run|Hold|Jog|Home|Queue|Door)/i.test(state))
                        this.pending.idleSince = null;
                    else
                        this.pending.idleSince ??= now;
                }
                this.statusWaiter?.resolve(this.status);
            }
            else if (/^\[VER:/i.test(response)) {
                this.firmwareVersion = response.slice(5).replace(/:\]$/, "");
            }
            else if (/^\[OPT:/i.test(response)) {
                this.firmwareOptions = response.slice(5).replace(/\]$/, "");
            }
            else if (/^\[GC:/i.test(response)) {
                this.parserState = response.slice(4).replace(/\]$/, "").split(" ").filter(Boolean);
            }
            else if (/^\[MSG:Pgm End\]$/i.test(response)) {
                this.programEnded = true;
            }
            else if (/^ALARM:/i.test(response)) {
                this.rejectPending(new Error(`Controller alarm: ${response}`));
            }
            else if (/^error:/i.test(response)) {
                this.rejectPending(new Error(`Controller rejected command: ${response}`));
            }
            else {
                const setting = parseSettingLine(response);
                if (setting) {
                    if (setting[0] === 13 && (setting[1] === 0 || setting[1] === 1)) {
                        if (this.reportUnits === null && setting[1] === 1) {
                            const scalePoint = (point) => point && ({ xMm: point.xMm * 25.4, yMm: point.yMm * 25.4 });
                            this.workOffset = scalePoint(this.workOffset);
                            if (this.position) {
                                this.position = { machine: scalePoint(this.position.machine), work: scalePoint(this.position.work) };
                            }
                            if (this.report?.feedMmPerMinute != null)
                                this.report.feedMmPerMinute *= 25.4;
                        }
                        this.reportUnits = setting[1];
                    }
                    this.grblSettings.set(setting[0], setting[1]);
                }
                else if (/^ok$/i.test(response)) {
                    this.pending?.resolve();
                }
            }
        }
    }
    updatePosition(report) {
        // $13=1 makes the controller report positions in inches; everything else in this app is millimetres.
        const unitScale = this.reportUnits === 1 ? 25.4 : 1;
        const read = (name) => {
            const match = new RegExp(`[|<,]${name}:([+-]?\\d+(?:\\.\\d+)?),([+-]?\\d+(?:\\.\\d+)?)`).exec(report);
            return match ? { xMm: Number(match[1]) * unitScale, yMm: Number(match[2]) * unitScale } : null;
        };
        const offset = read("WCO");
        if (offset)
            this.workOffset = offset;
        const machine = read("MPos");
        const work = read("WPos");
        if (machine) {
            this.position = {
                machine,
                work: this.workOffset
                    ? { xMm: machine.xMm - this.workOffset.xMm, yMm: machine.yMm - this.workOffset.yMm }
                    : null
            };
        }
        else if (work) {
            this.position = {
                work,
                machine: this.workOffset
                    ? { xMm: work.xMm + this.workOffset.xMm, yMm: work.yMm + this.workOffset.yMm }
                    : null
            };
        }
    }
    // Parses the optional fields of a status report (Bf, FS, Ov, A, Pn) into `report`; feed is in mm/min.
    updateReport(report) {
        const body = /^<([^>]*)>$/.exec(report)?.[1];
        if (!body)
            return;
        const fields = Object.fromEntries(body.split("|").slice(1).map((field) => {
            const separator = field.indexOf(":");
            return separator < 0 ? [field, ""] : [field.slice(0, separator), field.slice(separator + 1)];
        }));
        const unitScale = this.reportUnits === 1 ? 25.4 : 1;
        const numbers = (text) => text === undefined ? [] : text.split(",").map((value) => value.trim() === "" ? NaN : Number(value));
        const buffers = numbers(fields.Bf);
        const feed = numbers(fields.FS);
        const overrides = numbers(fields.Ov);
        this.report = {
            plannerBlocks: Number.isFinite(buffers[0]) ? buffers[0] : null,
            serialBytes: Number.isFinite(buffers[1]) ? buffers[1] : null,
            feedMmPerMinute: Number.isFinite(feed[0]) ? feed[0] * unitScale : null,
            spindleRpm: Number.isFinite(feed[1]) ? feed[1] : null,
            overrides: overrides.length === 3 && overrides.every(Number.isFinite)
                ? { feedPercent: overrides[0], rapidPercent: overrides[1], spindlePercent: overrides[2] }
                : null,
            activeSignals: fields.A ?? "",
            pins: fields.Pn ?? ""
        };
    }
    // Asks for a status report without waiting; the reply updates `position` and `status`.
    requestStatusReport() {
        if (this.busy && this.serialPort.isOpen)
            this.serialPort.write("?");
    }
    // Reads the head position without moving the machine; null when the controller does not answer.
    async readPosition() {
        if (this.busy || this.jogging)
            throw new Error("Cannot read the position while machine motion is running");
        this.position = null;
        const status = await this.queryStatus({ timeoutMs: 1000 });
        if (!status)
            throw new Error("The controller did not report a position");
        return { status, position: this.position };
    }
    // Makes the current head position X0 Y0 of a work coordinate system (G54-G59 -> P1-P6).
    async setZeroHere(slot = 1) {
        if (this.busy || this.jogging)
            throw new Error("Cannot change the zero while machine motion is running");
        if (!Number.isInteger(slot) || slot < 1 || slot > 6)
            throw new RangeError("The work coordinate slot must be 1 to 6");
        await this.sendLine(`G10 L20 P${slot} X0 Y0`);
    }
    // Runs the homing cycle ($H). The machine moves to its limit switches, so callers must confirm first.
    async home({ timeoutMs = 120000 } = {}) {
        if (this.busy || this.jogging)
            throw new Error("Cannot home while machine motion is running");
        await this.sendLine("$H", { timeoutMs });
    }
    async jog(axis, distanceMm, feedMmPerMinute) {
        if (this.busy || this.jogging)
            throw new Error("Cannot jog while another machine motion is active");
        this.assertReadyForJob();
        const normalizedAxis = typeof axis === "string" ? axis.toUpperCase() : "";
        if (!["X", "Y", "Z"].includes(normalizedAxis))
            throw new TypeError("Jog axis must be X, Y, or Z");
        if (!Number.isFinite(distanceMm) || distanceMm === 0 || Math.abs(distanceMm) > 100) {
            throw new RangeError("Jog distance must be a non-zero metric value no greater than 100 mm");
        }
        if (!Number.isFinite(feedMmPerMinute) || feedMmPerMinute < 10) {
            throw new RangeError("Jog feed must be at least 10 mm/min");
        }
        const axisSettings = availableJogAxes(this.settings).find(({ axis: candidate }) => candidate === normalizedAxis);
        if (!axisSettings)
            throw new RangeError(`The controller has no configured travel and rate for axis ${normalizedAxis}`);
        if (feedMmPerMinute > axisSettings.maxFeedMmPerMinute) {
            throw new RangeError(`Jog feed exceeds the configured maximum for axis ${normalizedAxis}`);
        }
        this.jogging = true;
        this.cancelRequested = false;
        this.programEnded = false;
        try {
            const state = await this.queryStatus({ timeoutMs: 1000 });
            if (state !== "Idle")
                throw new Error(`Cannot jog while the controller is in ${state ?? "an unknown"} state`);
            const format = (value) => Number(value.toFixed(3)).toString();
            const command = `$J=G91G21${normalizedAxis}${format(distanceMm)}F${format(feedMmPerMinute)}`;
            const timeoutMs = Math.ceil(Math.abs(distanceMm) / feedMmPerMinute * 60_000 * 2 + 10_000);
            await this.sendLine(command);
            await this.waitForIdle({ pollIntervalMs: 100, timeoutMs });
        }
        catch (error) {
            if (this.status === "Jog") {
                try {
                    this.serialPort.write("\x85");
                    await new Promise((resolve, reject) => this.serialPort.drain((drainError) => drainError ? reject(drainError) : resolve()));
                    await this.waitForIdle({ pollIntervalMs: 100, timeoutMs: 5000 });
                }
                catch (cancelError) {
                    throw new AggregateError([error, cancelError], `Jog failed and cancellation was not confirmed: ${cancelError.message}`);
                }
            }
            throw error;
        }
        finally {
            this.jogging = false;
        }
    }
    get settings() {
        return Object.fromEntries([...this.grblSettings].map(([number, value]) => [`$${number}`, value]));
    }
    async querySettings() {
        if (this.busy || this.jogging)
            throw new Error("Cannot query controller settings while machine motion is running");
        this.grblSettings.clear();
        await this.sendLine("$$");
        return this.settings;
    }
    async queryStatus({ timeoutMs = 250 } = {}) {
        if (!this.serialPort.isOpen)
            throw new Error("Cannot query a closed serial connection");
        if (this.serialError)
            throw this.serialError;
        if (this.statusWaiter)
            throw new Error("A GRBL status query is already pending");
        this.status = null;
        const result = new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                if (this.statusWaiter?.timer === timer) {
                    this.statusWaiter = null;
                    resolve(null);
                }
            }, timeoutMs);
            this.statusWaiter = {
                timer,
                resolve: (status) => {
                    clearTimeout(timer);
                    this.statusWaiter = null;
                    resolve(status);
                },
                reject: (error) => {
                    clearTimeout(timer);
                    this.statusWaiter = null;
                    reject(error);
                }
            };
        });
        try {
            this.serialPort.write("?");
            await new Promise((resolve, reject) => this.serialPort.drain((error) => error ? reject(error) : resolve()));
        }
        catch (error) {
            this.statusWaiter?.reject(error);
        }
        return result;
    }
    async detectBaudRate(baudRates, { probeTimeoutMs = 300 } = {}) {
        if (this.busy)
            throw new Error("Cannot detect the serial baud rate while a machine job is running");
        if (!Array.isArray(baudRates) || baudRates.length === 0
            || baudRates.some((baudRate) => !Number.isSafeInteger(baudRate) || baudRate < 1200 || baudRate > 1000000)) {
            throw new TypeError("Baud rate candidates must be valid serial speeds");
        }
        for (const baudRate of baudRates) {
            await new Promise((resolve, reject) => {
                this.serialPort.update({ baudRate }, (error) => error ? reject(error) : resolve());
            });
            if (await this.queryStatus({ timeoutMs: probeTimeoutMs }))
                return baudRate;
        }
        return null;
    }
    rejectPending(error) {
        if (!this.pending)
            return;
        this.pending.reject(error);
    }
    async sendLine(line, { timeoutMs = this.acknowledgementTimeoutMs } = {}) {
        if (this.serialError)
            throw this.serialError;
        if (this.pending)
            throw new Error("A GRBL command is already awaiting acknowledgement");
        const result = new Promise((resolve, reject) => {
            // Motion and hold can legitimately delay acknowledgements; repeated idle cannot.
            const pending = {
                lastProgressAt: Date.now(),
                idleSince: null,
                resolve: () => {
                    clearInterval(pending.timer);
                    this.pending = null;
                    resolve();
                },
                reject: (error) => {
                    clearInterval(pending.timer);
                    this.pending = null;
                    reject(error);
                },
                timer: null
            };
            pending.timer = setInterval(() => {
                if (this.pending !== pending)
                    return;
                const now = Date.now();
                if (now - pending.lastProgressAt > timeoutMs
                    || (pending.idleSince !== null && now - pending.idleSince > timeoutMs + 1000)) {
                    pending.reject(new Error(`Timed out waiting for controller acknowledgement: ${line}`));
                    return;
                }
                try {
                    this.serialPort.write("?");
                }
                catch (error) {
                    pending.reject(error);
                }
            }, watchdogIntervalMs(timeoutMs));
            this.pending = pending;
        });
        try {
            this.serialPort.write(`${line}\n`);
            await new Promise((resolve, reject) => this.serialPort.drain((error) => error ? reject(error) : resolve()));
            await result;
        }
        catch (error) {
            this.rejectPending(error);
            throw error;
        }
    }
    async sendJob(gcode) {
        if (this.busy || this.jogging)
            throw new Error("A machine motion is already running");
        this.assertReadyForJob();
        this.busy = true;
        this.cancelRequested = false;
        this.paused = false;
        this.programEnded = false;
        const lines = gcode.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
        try {
            for (const [index, line] of lines.entries()) {
                await this.waitWhilePaused();
                if (this.cancelRequested)
                    throw new Error(jobStoppedMessage);
                await this.sendLine(line);
                this.onProgress({ completed: index + 1, total: lines.length });
            }
            await this.waitForIdle();
        }
        catch (error) {
            if (this.cancelRequested) {
                try {
                    await this.resetAfterStop();
                }
                catch (resetError) {
                    this.resetFailed = true;
                    throw new AggregateError([error, resetError], `Job stopped and the controller reset failed: ${resetError.message}`);
                }
                throw error;
            }
            try {
                this.serialPort.write("!");
            }
            catch (stopError) {
                throw new AggregateError([error, stopError], "Job failed and feed hold could not be sent");
            }
            throw error;
        }
        finally {
            this.busy = false;
        }
    }
    assertReadyForJob() {
        if (this.resetFailed) {
            throw new CommBurnError("grbl.resetNotConfirmed", {}, {
                message: "Controller reset was not confirmed; disconnect and check the machine before starting another job"
            });
        }
    }
    async waitForIdle({ pollIntervalMs = 250, timeoutMs = 30 * 60 * 1000 } = {}) {
        const startedAt = Date.now();
        let idleReports = 0;
        while (Date.now() - startedAt < timeoutMs) {
            if (this.cancelRequested)
                throw new Error(jobStoppedMessage);
            if (this.serialError)
                throw this.serialError;
            this.serialPort.write("?");
            await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
            if (this.status === "Idle") {
                idleReports += 1;
                if (idleReports === 2)
                    return;
            }
            else if (this.programEnded && !/^(Run|Jog|Home|Hold)/.test(this.status ?? "")) {
                // "[MSG:Pgm End]" is sent after the planner drains, so a non-motion state means the job finished.
                return;
            }
            else {
                idleReports = 0;
                if (this.status === "Alarm" || this.status === "Door") {
                    throw new Error(`Controller entered ${this.status} state`);
                }
            }
        }
        throw new Error("Timed out waiting for the controller to become idle");
    }
    async waitWhilePaused() {
        while (this.paused && !this.cancelRequested) {
            if (this.serialError)
                throw this.serialError;
            await new Promise((resolve) => {
                this.resumeWaiter = resolve;
            });
        }
        if (this.serialError)
            throw this.serialError;
    }
    wakeJob() {
        const wake = this.resumeWaiter;
        this.resumeWaiter = null;
        wake?.();
    }
    // Feed hold: the controller decelerates and keeps its buffered moves until resumed.
    pauseJob() {
        if (!this.busy)
            throw new Error("No machine job is currently running");
        if (this.paused || this.cancelRequested)
            return;
        this.paused = true;
        this.serialPort.write("!");
    }
    resumeJob() {
        if (!this.busy)
            throw new Error("No machine job is currently running");
        if (!this.paused)
            return;
        this.paused = false;
        this.serialPort.write("~");
        this.wakeJob();
    }
    stopJob() {
        if (!this.busy)
            throw new Error("No machine job is currently running");
        if (this.cancelRequested)
            return;
        this.cancelRequested = true;
        this.paused = false;
        this.serialPort.write("!");
        this.pending?.reject(new Error(jobStoppedMessage));
        this.wakeJob();
    }
    // Soft reset flushes the controller's buffer; it is sent only once the machine reports hold or idle.
    async resetAfterStop({ timeoutMs = 5000 } = {}) {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
            const status = await this.queryStatus({ timeoutMs: 250 });
            if (status === "Idle" || status === "Hold" || status === "Hold:0") {
                this.serialPort.write("\x18");
                await new Promise((resolve, reject) => this.serialPort.drain((error) => error ? reject(error) : resolve()));
                while (Date.now() < deadline) {
                    const ready = await this.queryStatus({ timeoutMs: 250 });
                    if (ready === "Idle")
                        return;
                    if (ready && /^(Alarm|Door)/.test(ready))
                        throw new Error(`Controller entered ${ready} state after reset`);
                    if (ready)
                        await new Promise((resolve) => setTimeout(resolve, 50));
                }
                throw new Error("The controller did not become idle after reset");
            }
            if (status)
                await new Promise((resolve) => setTimeout(resolve, 50));
        }
        throw new Error("The controller did not reach feed hold; soft reset was not sent");
    }
    async close() {
        if (this.busy || this.jogging)
            throw new Error("Cannot disconnect while machine motion is running; stop it first");
        this.statusWaiter?.reject(new Error("Serial connection closed during a status query"));
        this.closing = true;
        try {
            if (this.serialPort.isOpen) {
                await new Promise((resolve, reject) => this.serialPort.close((error) => error ? reject(error) : resolve()));
            }
            this.serialPort.off("data", this.handleData);
            this.serialPort.off("error", this.handleError);
            this.serialPort.off("close", this.handleClose);
        }
        finally {
            this.closing = false;
        }
    }
}
