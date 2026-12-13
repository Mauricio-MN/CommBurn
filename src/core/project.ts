import { createDocument } from "./document.js";
import { CommBurnRangeError, CommBurnTypeError } from "./i18n.js";
import {
  convertProjectEnvelope,
  CURRENT_PROJECT_VERSION,
  PROJECT_FORMAT
} from "./project-conversions.js";
import type { ProjectEnvelope } from "./project-conversions.js";

const MAX_PROJECT_BYTES = 50 * 1024 * 1024;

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
    throw new CommBurnRangeError("project.tooLarge", { maxBytes: MAX_PROJECT_BYTES }, { message: "The exported project exceeds the 50 MB limit" });
  }
  return source;
}

export function parseProject(source: unknown): ReturnType<typeof createDocument> {
  if (typeof source !== "string") {
    throw new CommBurnTypeError("project.invalidSource", {}, { message: "Project source must be a JSON string" });
  }
  let project: ProjectEnvelope;
  try {
    project = JSON.parse(source) as ProjectEnvelope;
  } catch (error) {
    throw new CommBurnTypeError("project.invalidJson", {}, { message: "Project file does not contain valid JSON", cause: error });
  }
  return createDocument(convertProjectEnvelope(project).document as ProjectDocumentInput);
}
