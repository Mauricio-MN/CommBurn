import { CommBurnTypeError } from "./i18n.js";

export const PROJECT_FORMAT = "commburn-project";
export const CURRENT_PROJECT_VERSION = 4;

// The persisted project envelope as read from JSON: fields are only trusted
// after convertProjectEnvelope validates them, and unknown fields ride along
// untouched through conversions.
export type ProjectEnvelope = {
  format?: string;
  version?: number;
  units?: string;
  document?: unknown;
  [key: string]: unknown;
};

type ProjectConversion = (project: ProjectEnvelope) => ProjectEnvelope;

const CONVERSIONS = new Map<number, ProjectConversion>([
  [1, (project) => ({
    ...project,
    version: 2,
    units: "mm"
  })],
  // Text gained optional weight and style; older text omits them and reads as normal.
  [2, (project) => ({
    ...project,
    version: 3
  })],
  [3, (project) => ({
    ...project,
    version: 4
  })]
]);

function unsupportedProject(project: ProjectEnvelope | null | undefined): CommBurnTypeError {
  return new CommBurnTypeError(
    "project.unsupportedFormat",
    { version: project?.version },
    { message: "Unknown CommBurn project format or unsupported version" }
  );
}

export function convertProjectEnvelope(project: ProjectEnvelope | null | undefined): ProjectEnvelope {
  if (project?.format !== PROJECT_FORMAT || !project.document
    || !Number.isInteger(project.version) || project.version < 1
    || project.version > CURRENT_PROJECT_VERSION) {
    throw unsupportedProject(project);
  }

  let converted: ProjectEnvelope = project;
  while (converted.version < CURRENT_PROJECT_VERSION) {
    const conversion = CONVERSIONS.get(converted.version);
    if (!conversion) throw unsupportedProject(converted);
    const next = conversion(converted);
    if (next.version !== converted.version + 1) throw unsupportedProject(converted);
    converted = next;
  }

  if (converted.version === CURRENT_PROJECT_VERSION && converted.units !== "mm") {
    throw unsupportedProject(converted);
  }
  return converted;
}
