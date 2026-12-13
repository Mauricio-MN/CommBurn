import { createMotionBlock, createMotionLimits, junctionSpeed, simulatedMachineSettings, speedProfile } from "./motion-model.js";
import type { LayerOperation } from "../core/layers.js";

// A point in machine coordinates, in millimetres.
export type MachinePoint = {
  xMm: number;
  yMm: number;
};

// GRBL settings the motion model reads: $11 junction deviation in mm,
// $110/$111 max rates in mm/min, $120/$121 accelerations in mm/s². A
// controller report may be missing or partial, hence every field optional.
export type MotionSettingsInput = {
  $11?: number;
  $110?: number;
  $111?: number;
  $120?: number;
  $121?: number;
} | null | undefined;

// One planned path: rapids carry no feed; work paths run at the layer feed
// in mm/min under one layer operation.
export type JobPlanPath =
  | { kind: "travel"; points: MachinePoint[] }
  | { kind: "work"; operation: LayerOperation; feedMmPerMinute: number; points: MachinePoint[] };

// The slice of a planned job the estimate reads.
export type JobPlan = {
  gcode: string;
  paths: JobPlanPath[];
};

// Estimated seconds split by operation, plus rapids.
export type JobTimeEstimate = {
  workSeconds: Record<LayerOperation, number>;
  travelSeconds: number;
  totalSeconds: number;
  usingControllerSettings: boolean;
  initialTravelUnknown: boolean;
};

type MotionLimits = ReturnType<typeof createMotionLimits>;

export function usableMotionSettings(settings: MotionSettingsInput): boolean {
  return (["$110", "$111", "$120", "$121"] as const).every((key) => Number.isFinite(settings?.[key]) && settings[key] > 0)
    && Number.isFinite(settings?.$11) && settings.$11 >= 0;
}

function pathTime(points: MachinePoint[], feedMmPerMinute: number, rapid: boolean, limits: MotionLimits): number {
  const blocks = [];
  for (let index = 1; index < points.length; index += 1) {
    const block = createMotionBlock({ from: points[index - 1], to: points[index], feedMmPerMinute, rapid }, limits);
    if (block.distanceMm > 0) blocks.push(block);
  }
  if (!blocks.length) return 0;
  const speeds = new Float64Array(blocks.length + 1);
  for (let i = 1; i < blocks.length; i += 1) {
    speeds[i] = junctionSpeed(blocks[i - 1], blocks[i], limits);
  }
  for (let i = blocks.length - 1; i >= 0; i -= 1) {
    speeds[i] = Math.min(speeds[i], Math.sqrt(speeds[i + 1] ** 2 + 2 * blocks[i].acceleration * blocks[i].distanceMm));
  }
  let seconds = 0;
  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i];
    speeds[i + 1] = Math.min(speeds[i + 1], Math.sqrt(speeds[i] ** 2 + 2 * block.acceleration * block.distanceMm));
    seconds += speedProfile(block.distanceMm, speeds[i], speeds[i + 1], block.maxSpeed, block.acceleration).duration;
  }
  return seconds;
}

// Stops at each work/rapid path boundary; actual controller buffering and synchronization may differ.
export function estimateJobTime(plan: JobPlan, settings: MotionSettingsInput): JobTimeEstimate {
  const usingControllerSettings = usableMotionSettings(settings);
  // usableMotionSettings just proved every field createMotionLimits reads.
  const limits = createMotionLimits(usingControllerSettings ? settings as Parameters<typeof createMotionLimits>[0] : simulatedMachineSettings);
  const workSeconds: Record<LayerOperation, number> = { engrave: 0, cut: 0, fill: 0 };
  let travelSeconds = 0;
  const relative = plan.gcode.split(/\r?\n/).some((line) => line === "G91");
  const firstWork = plan.paths.find((path) => path.kind === "work");
  if (relative && firstWork) {
    travelSeconds += pathTime([{ xMm: 0, yMm: 0 }, firstWork.points[0]], 0, true, limits);
  }
  for (const path of plan.paths) {
    if (path.kind === "travel") {
      travelSeconds += pathTime(path.points, 0, true, limits);
    } else {
      workSeconds[path.operation] += pathTime(path.points, path.feedMmPerMinute, false, limits);
    }
  }
  return {
    workSeconds,
    travelSeconds,
    totalSeconds: Object.values(workSeconds).reduce((sum, seconds) => sum + seconds, travelSeconds),
    usingControllerSettings,
    initialTravelUnknown: !relative
  };
}
