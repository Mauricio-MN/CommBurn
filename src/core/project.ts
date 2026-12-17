import { createDocument } from "./document.js";
import { CommBurnRangeError, CommBurnTypeError } from "./i18n.js";
import {
  convertProjectEnvelope,
  CURRENT_PROJECT_VERSION,
  inspectProjectCorrections,
  PROJECT_FORMAT
} from "./project-conversions.js";
import type { ProjectCorrection, ProjectEnvelope } from "./project-conversions.js";

// Saved and opened projects are read as one JSON string, so the limit stays well below JS string limits.
export const MAX_PROJECT_BYTES = 256 * 1024 * 1024;

// The document input createDocument accepts; it validates and normalizes
// every field, so callers may pass a partial or untrusted shape.
export type ProjectDocumentInput = Parameters<typeof createDocument>[0];

export function serializeProject(input: ProjectDocumentInput): string {
  const document = createDocument(input);
  const source = JSON.stringify({
    format: PROJECT_FORMAT,
    version: CURRENT_PROJECT_VERSION,
    units: "mm",
    document
  }, null, 2);
  if (new TextEncoder().encode(source).byteLength > MAX_PROJECT_BYTES) {
    throw new CommBurnRangeError("project.tooLarge", { maxBytes: MAX_PROJECT_BYTES }, { message: `The exported project exceeds the ${MAX_PROJECT_BYTES / (1024 * 1024)} MB limit` });
  }
  return source;
}

function parseEnvelope(source: unknown): ProjectEnvelope {
  if (typeof source !== "string") {
    throw new CommBurnTypeError("project.invalidSource", {}, { message: "Project source must be a JSON string" });
  }
  try {
    return JSON.parse(source) as ProjectEnvelope;
  } catch (error) {
    throw new CommBurnTypeError("project.invalidJson", {}, { message: "Project file does not contain valid JSON", cause: error });
  }
}

// Known per-version corrections opening this source would apply, without
// loading or changing anything. The UI shows them in a correction dialog
// and only calls parseProject after the user accepts; an empty list means
// a current-version file that opens exactly as before.
export function inspectProjectSource(source: unknown): { version: number; corrections: ProjectCorrection[] } {
  const project = parseEnvelope(source);
  return { version: project.version as number, corrections: inspectProjectCorrections(project) };
}

export function parseProject(source: unknown): ReturnType<typeof createDocument> {
  return createDocument(convertProjectEnvelope(parseEnvelope(source)).document as ProjectDocumentInput);
}
