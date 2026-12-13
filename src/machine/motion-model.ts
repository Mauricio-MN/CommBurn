import { junctionSpeedLimit } from "../core/grbl-motion.js";
import type { UnitDirection } from "../core/grbl-motion.js";

// GRBL $$ settings the motion model reads: $11 junction deviation in mm,
// $110/$111 max rates in mm/min, $120/$121 accelerations in mm/s².
export type MotionSettings = {
  $11: number;
  $110: number;
  $111: number;
  $120: number;
  $121: number;
};

// The full simulated controller report, including $13 (report in inches).
export type MachineSettings = MotionSettings & {
  $13: number;
};

// Per-axis values keyed by axis letter.
export type AxisValues = {
  x: number;
  y: number;
};

// Motion limits derived from controller settings: rates in mm/s,
// accelerations in mm/s², junction deviation in mm.
export type MotionLimits = {
  maxRateMmPerSecond: AxisValues;
  accelerationMmPerSecond2: AxisValues;
  junctionDeviationMm: number;
};

// A point in machine coordinates, in millimetres.
export type MotionPoint = {
  xMm: number;
  yMm: number;
};

// One straight move. feedMmPerMinute is the programmed feed in mm/min and
// may be unset for rapids, which run at the axis limits instead.
export type MotionBlockInput = {
  from: MotionPoint;
  to: MotionPoint;
  feedMmPerMinute: number | undefined;
  rapid: boolean;
};

// A move with its limits resolved: distanceMm in mm, maxSpeed in mm/s and
// acceleration in mm/s², both already capped by the per-axis limits.
export type MotionBlock = {
  from: MotionPoint;
  to: MotionPoint;
  distanceMm: number;
  direction: UnitDirection;
  maxSpeed: number;
  acceleration: number;
};

// Modal G-code state carried between lines: motion mode, distance mode and
// the programmed feed in mm/min, unset until the first F word.
export type GcodeModal = {
  motion: "G0" | "G1";
  relative: boolean;
  feedMmPerMinute: number | undefined;
};

// A motion read from one line: target words in mm, each unset when the line
// does not move that axis.
export type GcodeMotion = {
  rapid: boolean;
  x: number | undefined;
  y: number | undefined;
};

export type InterpretedGcodeLine = {
  modal: GcodeModal;
  motion: GcodeMotion | null;
  error: number | null;
};

// A trapezoidal speed profile: speeds in mm/s, distances in mm, duration in
// seconds.
export type SpeedProfile = {
  entrySpeed: number;
  exitSpeed: number;
  peak: number;
  accelerationDistance: number;
  cruiseDistance: number;
  duration: number;
};

// A committed block's profile, with the acceleration in mm/s² it was timed
// with.
export type MotionBlockProfile = SpeedProfile & {
  acceleration: number;
};

// A block queued in the planner: times are seconds on the caller's clock,
// exitSpeed is in mm/s, and profile is set once the block is committed.
export type PlannedMotionBlock = MotionBlock & {
  acceptedAt: number;
  committed: boolean;
  start: number;
  end: number;
  exitSpeed: number;
  profile?: MotionBlockProfile;
};

export type MotionPlannerOptions = {
  limits: MotionLimits;
  capacity?: number;
  lookaheadSeconds?: number;
};

// Virtual machine motion limits. A real controller reports its own values through $$.
export const simulatedMachineSettings: Readonly<MachineSettings> = Object.freeze({
  $11: 0.01,
  $13: 0,
  $110: 6000,
  $111: 6000,
  $120: 500,
  $121: 500
});

export function createMotionLimits(settings: MotionSettings = simulatedMachineSettings): MotionLimits {
  return {
    maxRateMmPerSecond: { x: settings.$110 / 60, y: settings.$111 / 60 },
    accelerationMmPerSecond2: { x: settings.$120, y: settings.$121 },
    junctionDeviationMm: settings.$11
  };
}

// Reads the G-code words of one line. Motion needs G0/G1 modal state plus X or Y words.
export function interpretGcodeLine(line: string, modal: GcodeModal): InterpretedGcodeLine {
  const words: [string, number][] = [...line.toUpperCase().matchAll(/([A-Z])([+-]?(?:\d+\.?\d*|\.\d+))/g)]
    .map(([, letter, value]): [string, number] => [letter, Number(value)]);
  const codes = words.filter(([letter]) => letter === "G").map(([, value]) => value);
  const word = (letter: string): number | undefined => words.findLast(([name]) => name === letter)?.[1];
  const next = { ...modal };
  if (codes.includes(90)) next.relative = false;
  if (codes.includes(91)) next.relative = true;
  if (codes.includes(0)) next.motion = "G0";
  if (codes.includes(1)) next.motion = "G1";
  if (word("F") !== undefined) next.feedMmPerMinute = word("F");

  const x = word("X");
  const y = word("Y");
  const isMotion = (x !== undefined || y !== undefined)
    && !codes.some((code) => code === 10 || code === 28 || code === 30 || code === 92);
  if (!isMotion) return { modal: next, motion: null, error: null };
  if (next.motion === "G1" && !(next.feedMmPerMinute > 0)) return { modal: next, motion: null, error: 22 };
  return { modal: next, motion: { rapid: next.motion === "G0", x, y }, error: null };
}

export function createMotionBlock({ from, to, feedMmPerMinute, rapid }: MotionBlockInput, limits: MotionLimits): MotionBlock {
  const dx = to.xMm - from.xMm;
  const dy = to.yMm - from.yMm;
  const distanceMm = Math.hypot(dx, dy);
  const direction = distanceMm > 0 ? { x: dx / distanceMm, y: dy / distanceMm } : { x: 0, y: 0 };
  let maxSpeed = rapid ? Infinity : feedMmPerMinute / 60;
  let acceleration = Infinity;
  for (const [axis, share] of [["x", Math.abs(direction.x)], ["y", Math.abs(direction.y)]] as ["x" | "y", number][]) {
    if (share < 1e-12) continue;
    maxSpeed = Math.min(maxSpeed, limits.maxRateMmPerSecond[axis] / share);
    acceleration = Math.min(acceleration, limits.accelerationMmPerSecond2[axis] / share);
  }
  return { from, to, distanceMm, direction, maxSpeed, acceleration };
}

// Fastest speed through the corner between two blocks, using the GRBL junction deviation rule.
export function junctionSpeed(previous: MotionBlock, next: MotionBlock, limits: MotionLimits): number {
  const cap = Math.min(previous.maxSpeed, next.maxSpeed);
  const acceleration = Math.min(previous.acceleration, next.acceleration);
  return junctionSpeedLimit(previous.direction, next.direction, acceleration, limits.junctionDeviationMm, cap);
}

// Trapezoidal move that starts and ends at the given speeds, never exceeding maxSpeed or acceleration.
// Speeds are in mm/s and acceleration in mm/s².
export function speedProfile(distanceMm: number, entrySpeed: number, exitSpeed: number, maxSpeed: number, acceleration: number): SpeedProfile {
  const entry = Math.min(entrySpeed, maxSpeed, Math.sqrt(exitSpeed ** 2 + 2 * acceleration * distanceMm));
  const exit = Math.min(exitSpeed, maxSpeed, Math.sqrt(entry ** 2 + 2 * acceleration * distanceMm));
  const peak = Math.min(maxSpeed, Math.sqrt(acceleration * distanceMm + (entry ** 2 + exit ** 2) / 2));
  const accelerationDistance = (peak ** 2 - entry ** 2) / (2 * acceleration);
  const decelerationDistance = (peak ** 2 - exit ** 2) / (2 * acceleration);
  const cruiseDistance = Math.max(0, distanceMm - accelerationDistance - decelerationDistance);
  const duration = (peak - entry) / acceleration + (peak - exit) / acceleration + cruiseDistance / peak;
  return { entrySpeed: entry, exitSpeed: exit, peak, accelerationDistance, cruiseDistance, duration };
}

// Distance covered after `seconds` of a committed block, following the trapezoid it was timed with.
export function distanceAlongBlock(block: { distanceMm: number; profile: MotionBlockProfile }, seconds: number): number {
  const { entrySpeed, peak, acceleration, accelerationDistance, cruiseDistance, duration } = block.profile;
  seconds = Math.min(Math.max(seconds, 0), duration);
  const accelerationTime = (peak - entrySpeed) / acceleration;
  if (seconds <= accelerationTime) return entrySpeed * seconds + 0.5 * acceleration * seconds ** 2;
  const cruiseTime = cruiseDistance / peak;
  if (seconds <= accelerationTime + cruiseTime) return accelerationDistance + peak * (seconds - accelerationTime);
  const braking = seconds - accelerationTime - cruiseTime;
  const distance = accelerationDistance + cruiseDistance + peak * braking - 0.5 * acceleration * braking ** 2;
  return Math.min(block.distanceMm, distance);
}

export function speedAlongBlock(block: { profile: MotionBlockProfile }, seconds: number): number {
  const { entrySpeed, exitSpeed, peak, acceleration, cruiseDistance, duration } = block.profile;
  const time = Math.max(0, Math.min(seconds, duration));
  const accelerationTime = (peak - entrySpeed) / acceleration;
  if (time <= accelerationTime) return Math.min(peak, entrySpeed + acceleration * time);
  const cruiseTime = cruiseDistance / peak;
  if (time <= accelerationTime + cruiseTime) return peak;
  return Math.max(exitSpeed, peak - acceleration * (time - accelerationTime - cruiseTime));
}

// Keeps queued motion blocks like a GRBL planner: each block is timed once its successor is known.
// All times are in seconds.
export class MotionPlanner {
  declare limits: MotionLimits;
  declare capacity: number;
  declare lookaheadSeconds: number;
  declare blocks: PlannedMotionBlock[];
  declare tail: { end: number; exitSpeed: number };
  declare pausedAt: number | null;

  constructor({ limits, capacity = 15, lookaheadSeconds = 0.02 }: MotionPlannerOptions) {
    this.limits = limits;
    this.capacity = capacity;
    this.lookaheadSeconds = lookaheadSeconds;
    this.blocks = [];
    this.tail = { end: 0, exitSpeed: 0 };
    this.pausedAt = null;
  }

  get size(): number {
    return this.blocks.length;
  }

  get full(): boolean {
    return this.blocks.length >= this.capacity;
  }

  add(block: MotionBlock, now: number): void {
    this.blocks.push({ ...block, acceptedAt: now, committed: false, start: 0, end: 0, exitSpeed: 0 });
  }

  clear(): void {
    this.blocks = [];
    this.tail = { end: 0, exitSpeed: 0 };
    this.pausedAt = null;
  }

  pause(now: number): void {
    this.pausedAt = now;
  }

  // Shifts committed blocks by the pause length so the running block resumes where it stopped.
  resume(now: number): void {
    const delay = now - this.pausedAt;
    for (const block of this.blocks) {
      if (block.committed) {
        block.start += delay;
        block.end += delay;
      } else {
        block.acceptedAt = now;
      }
    }
    this.pausedAt = null;
  }

  // Times every block whose successor is known, or whose lookahead expired, in queue order.
  commitReady(now: number): void {
    for (const [index, block] of this.blocks.entries()) {
      if (block.committed) continue;
      const next = this.blocks[index + 1];
      if (!next && now - block.acceptedAt < this.lookaheadSeconds) break;
      const previous = index > 0 ? this.blocks[index - 1] : this.tail;
      const start = Math.max(previous.end, block.acceptedAt);
      const exit = next ? junctionSpeed(block, next, this.limits) : 0;
      const profile = speedProfile(block.distanceMm, previous.exitSpeed, exit, block.maxSpeed, block.acceleration);
      Object.assign(block, {
        committed: true,
        start,
        end: start + profile.duration,
        exitSpeed: profile.exitSpeed,
        profile: { ...profile, acceleration: block.acceleration }
      });
    }
  }

  // The committed block being run at `now`, with the time into it; the clock stops while paused.
  activeBlock(now: number): { block: PlannedMotionBlock; seconds: number } | null {
    const block = this.blocks[0];
    if (!block?.committed) return null;
    const time = this.pausedAt ?? now;
    if (time < block.start) return null;
    return { block, seconds: Math.min(time, block.end) - block.start };
  }

  // Returns the blocks that finished by `now`, in order.
  update(now: number): PlannedMotionBlock[] {
    this.commitReady(now);
    const finished: PlannedMotionBlock[] = [];
    while (this.blocks[0]?.committed && this.blocks[0].end <= now) {
      const block = this.blocks.shift();
      this.tail = { end: block.end, exitSpeed: block.exitSpeed };
      finished.push(block);
      this.commitReady(now);
    }
    return finished;
  }
}
