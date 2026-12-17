import { DEFAULT_LAYER, normalizeLayers } from "./layers.js";
import type { FillAlgorithm, Layer, LayerOperation } from "./layers.js";
import { CommBurnRangeError, CommBurnTypeError } from "./i18n.js";
import { createTextOutlinePathData } from "./text-to-path.js";
import { decodeRaster, rasterLevels, rasterRowRuns, RASTER_MAX_PIXELS } from "./raster-engrave.js";
import type { EncodedRaster, RasterMode } from "./raster-engrave.js";
import { patternFillPaths } from "./pattern-fill.js";
import type { PatternFillAlgorithm } from "./pattern-fill.js";
import { SVGPathData } from "../../node_modules/svg-pathdata/dist/SVGPathData.js";

// Rotation and skew of one element, in degrees around its centre
// (text elements rotate around their pen origin instead).
export type ElementTransform = {
  rotationDeg: number;
  skewXDeg: number;
  skewYDeg: number;
};

type ElementBase = {
  id: string;
  // Top-left corner in document millimetres (text: pen origin, yMm is the baseline).
  xMm: number;
  yMm: number;
  layerId: string;
};

export type FontWeight = "normal" | "bold";
export type FontStyle = "normal" | "italic";

// Where a path paint colour comes from: the imported image colour, the
// layer colour, or no paint on that side.
export type PathColorMode = "image" | "layer" | "none";

export type TextElement = ElementBase & ElementTransform & {
  type: "text";
  text: string;
  // Glyph height (em size) in millimetres; line spacing follows it.
  fontSizeMm: number;
  // Horizontal glyph width relative to fontSizeMm; 1 keeps the font's proportions.
  stretchX: number;
  fontFamily: string;
  fontWeight: FontWeight;
  fontStyle: FontStyle;
};

export type ShapeElement = ElementBase & ElementTransform & {
  type: "rect" | "ellipse" | "line";
  widthMm: number;
  heightMm: number;
};

export type PathElement = ElementBase & ElementTransform & {
  type: "path";
  widthMm: number;
  heightMm: number;
  pathData: string;
  // Per-object laser power override in percent; absent means the layer power.
  powerPercent?: number;
  color?: string;
  fillColorMode?: PathColorMode;
  strokeColorMode?: PathColorMode;
  strokeWidthMm?: number;
};

export type ImageElement = ElementBase & ElementTransform & {
  type: "image";
  widthMm: number;
  heightMm: number;
  imageDataUri: string;
  preserveAspectRatio: string;
};

export type SvgImageElement = ElementBase & ElementTransform & {
  type: "svg-image";
  widthMm: number;
  heightMm: number;
  svgDataUri: string;
};

// One editable object on the stage; sizes and positions are millimetres.
export type DocumentElement = TextElement | ShapeElement | PathElement | ImageElement | SvgImageElement;

// The named stage point machine zero sits on, before axis inversions.
export type OriginPoint =
  | "top-left" | "top-center" | "top-right"
  | "left-center" | "center" | "right-center"
  | "bottom-left" | "bottom-center" | "bottom-right";

export type DocumentOrigin = {
  corner: OriginPoint;
  flipX: boolean;
  flipY: boolean;
};

// A normalized document: bed size in millimetres, layers, and elements.
export type DocumentModel = {
  widthMm: number;
  heightMm: number;
  origin: DocumentOrigin;
  layers: Layer[];
  elements: DocumentElement[];
};

// The untrusted input createDocument validates and normalizes; every field
// is optional and elements are checked one by one at runtime.
export type DocumentInput = {
  widthMm?: number;
  heightMm?: number;
  elements?: readonly unknown[];
  layers?: readonly Partial<Layer>[];
  origin?: Partial<DocumentOrigin>;
};

// A point in millimetres, in whichever space the caller is working in
// (document/stage or machine coordinates).
export type PointMm = {
  xMm: number;
  yMm: number;
};

// A document-space point as [xMm, yMm], the shape path geometry uses.
type PointTuple = [number, number];

// The machine reference derived from the origin: where machine zero sits on
// the stage (millimetres) and which way +X/+Y point.
export type MachineFrame = {
  originMm: PointMm;
  xDirection: 1 | -1;
  yDirection: 1 | -1;
};

// Job settings the planner reads: feeds in mm/min, power in percent,
// maxSpindleSpeed is the controller $30 value S words scale against.
export type GrblJobSettings = {
  laserPowerMode?: "M3" | "M4";
  rasters?: Record<string, EncodedRaster>;
  imageMode?: RasterMode;
  workCoordinateSystem?: WorkCoordinateSystem;
  feedMmPerMinute?: number;
  maxSpindleSpeed: number;
  powerPercent?: number;
  startFrom?: StartFromMode;
  startAnchor?: OriginPoint;
};

// One planned work path in machine millimetres; feedMmPerMinute is the
// layer feed (or the job override) it runs at.
export type GrblWorkPath = {
  kind: "work";
  elementId: string;
  layerId: string;
  operation: LayerOperation;
  algorithm: FillAlgorithm | "outline" | "raster";
  pass: number;
  powerPercent?: number;
  // Raster only: per-segment power as a fraction of the layer power.
  segmentPowerFractions?: number[];
  points: PointMm[];
  feedMmPerMinute: number;
};

// One rapid between work paths; the final return home has no element/layer.
export type GrblTravelPath = {
  kind: "travel";
  elementId: string | null;
  layerId: string | null;
  points: PointMm[];
};

export type GrblJobPath = GrblWorkPath | GrblTravelPath;

export type GrblJobStats = {
  workPathCount: number;
  rapidMoveCount: number;
  workDistanceMm: number;
  travelDistanceMm: number;
  startOffsetMm: PointMm;
  estimatedWorkTimeSecondsByOperation: Record<LayerOperation, number>;
};

// A planned job: the G-code plus every path in machine millimetres.
export type GrblJobPlan = {
  gcode: string;
  paths: GrblJobPath[];
  stats: GrblJobStats;
};

// A work path before the planner stamps the feed on it.
type DraftWorkPath = Omit<GrblWorkPath, "feedMmPerMinute">;

// The element fields fill and outline geometry read: an axis-aligned box in
// document millimetres. Path geometry also needs the path data itself.
type SizedBoxElement = {
  id: string;
  xMm: number;
  yMm: number;
  widthMm: number;
  heightMm: number;
};

type PathGeometryElement = SizedBoxElement & { pathData: string };

const ORIGIN_POINTS = new Set<OriginPoint>(["top-left", "top-center", "top-right", "left-center", "center", "right-center", "bottom-left", "bottom-center", "bottom-right"]);

function finiteNumber(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new CommBurnTypeError("document.invalidNumber", { label }, { message: `${label} must be a finite number of millimetres` });
  }
  return value;
}

function fontChoice<T extends string>(value: unknown, allowed: readonly T[], label: string): T {
  const choice = (value ?? "normal") as T;
  if (!allowed.includes(choice)) {
    throw new CommBurnRangeError("document.fontChoice", { label, value: String(choice) }, { message: `${label} must be one of ${allowed.join(", ")}` });
  }
  return choice;
}

function positiveNumber(value: unknown, label: string): number {

  const number = finiteNumber(value, label);

  if (number <= 0) throw new CommBurnRangeError("document.positiveNumber", { label }, { message: `${label} must be greater than zero` });
  return number;

}

function normalizeTransforms(element: Record<string, unknown>, id: string): ElementTransform {
  const rotationDeg = finiteNumber(element.rotationDeg ?? 0, `Element ${id} rotationDeg`);
  const skewXDeg = finiteNumber(element.skewXDeg ?? 0, `Element ${id} skewXDeg`);
  const skewYDeg = finiteNumber(element.skewYDeg ?? 0, `Element ${id} skewYDeg`);

  if (Math.abs(skewXDeg) >= 80 || Math.abs(skewYDeg) >= 80) {
    throw new RangeError(`Element ${id} warp angles must be between -80 and 80 degrees`);
  }

  return { rotationDeg, skewXDeg, skewYDeg };
}

function escapeXml(value: unknown): string {
  return String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&apos;");
}

function normalizeImageDataUri(value: unknown, id: string): string {
  if (typeof value !== "string") throw new TypeError(`Element ${id} imageDataUri must be an embedded PNG, JPEG, or WebP image`);
  const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match || match[2].length % 4 !== 0) {
    throw new TypeError(`Element ${id} imageDataUri must be an embedded PNG, JPEG, or WebP image`);
  }
  let bytes;
  try {
    bytes = atob(match[2]);
  } catch (error) {
    throw new TypeError(`Element ${id} imageDataUri has invalid base64 data`, { cause: error });
  }
  if (bytes.length > 25 * 1024 * 1024) throw new RangeError(`Element ${id} imageDataUri exceeds 25 MB`);
  const signature = [...bytes.slice(0, 12)].map((byte) => byte.charCodeAt(0));
  const validSignature = match[1] === "png"
    ? signature.slice(0, 8).join(",") === "137,80,78,71,13,10,26,10"
    : match[1] === "jpeg"
      ? signature[0] === 255 && signature[1] === 216 && signature[2] === 255
      : signature.slice(0, 4).join("") === "RIFF" && signature.slice(8, 12).join("") === "WEBP";
  if (!validSignature) throw new TypeError(`Element ${id} imageDataUri does not match its image format`);
  return value;
}

function normalizeSvgDataUri(value: unknown, id: string, nestingDepth = 0): string {
  if (typeof value !== "string") throw new TypeError(`Element ${id} svgDataUri must be an embedded sanitized SVG`);
  const match = /^data:image\/svg\+xml;base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match || match[1].length % 4 !== 0) {
    throw new TypeError(`Element ${id} svgDataUri must be an embedded sanitized SVG`);
  }
  if (nestingDepth > 8) throw new RangeError(`Element ${id} svgDataUri exceeds the nested SVG limit`);
  let source;
  try {
    const bytes = atob(match[1]);
    if (bytes.length > 10 * 1024 * 1024) throw new RangeError(`Element ${id} svgDataUri exceeds 10 MB`);
    source = new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(bytes, (byte) => byte.charCodeAt(0)));
  } catch (error) {
    if (error instanceof RangeError) throw error;
    throw new TypeError(`Element ${id} svgDataUri has invalid encoded XML`, { cause: error });
  }
  const unsafeMarkup = /<!DOCTYPE\b|<!ENTITY\b|<\s*(?:script|iframe|object|embed|audio|video|handler|listener)\b|\son[a-z]+\s*=|xml:base\s*=|&(?!(?:amp|lt|gt|quot|apos);)[A-Za-z_:][A-Za-z0-9_.:-]*;/i;
  const externalReference = /(?:href|src)\s*=\s*["'](?!\s*(?:#|data:image\/(?:svg\+xml|png|jpeg|webp);base64,))|url\(\s*["']?(?!#|data:image\/(?:svg\+xml|png|jpeg|webp);base64,)|@import\b/i;
  if (!/^<svg(?:\s|>)/i.test(source) || unsafeMarkup.test(source) || externalReference.test(source)) {
    throw new TypeError(`Element ${id} svgDataUri contains unsupported active or external content`);
  }
  for (const nested of source.matchAll(/data:image\/svg\+xml;base64,[A-Za-z0-9+/]+={0,2}/gi)) {
    normalizeSvgDataUri(nested[0], id, nestingDepth + 1);
  }
  return value;
}

function normalizeImageAspect(value: unknown, id: string): string {
  const aspect = (value ?? "xMidYMid meet") as string;
  if (aspect !== "none" && !/^x(?:Min|Mid|Max)Y(?:Min|Mid|Max) meet$/.test(aspect)) {
    throw new RangeError(`Element ${id} has an unsupported image preserveAspectRatio`);
  }
  return aspect;
}

function normalizeOrigin(origin: Partial<DocumentOrigin> = {}): DocumentOrigin {
  const corner = origin.corner ?? "top-left";
  if (!ORIGIN_POINTS.has(corner)) throw new CommBurnRangeError("document.invalidOrigin", { corner }, { message: `Unsupported origin corner: ${corner}` });
  const flipX = origin.flipX ?? false;
  const flipY = origin.flipY ?? false;
  if (typeof flipX !== "boolean" || typeof flipY !== "boolean") {
    throw new CommBurnTypeError("document.invalidAxes", {}, { message: "Axis inversion settings must be boolean" });
  }
  return { corner, flipX, flipY };
}

// Validates one untrusted element (project JSON, imports) into a normalized
// DocumentElement, keeping every editable value exactly as supplied.
function normalizeElement(rawElement: unknown, index: number, defaultLayerId: string): DocumentElement {
  if (!rawElement || typeof rawElement !== "object" || Array.isArray(rawElement)) {
    throw new TypeError(`Element ${index} must be an object`);
  }
  const element = rawElement as Record<string, unknown>;
  const id = String(element.id ?? `element-${index + 1}`);
  const xMm = finiteNumber(element.xMm, `Element ${id} xMm`);
  const yMm = finiteNumber(element.yMm, `Element ${id} yMm`);
  const transforms = normalizeTransforms(element, id);
  const layerId = String(element.layerId ?? defaultLayerId);

  if (element.type === "text") {
    if (typeof element.text !== "string") throw new TypeError(`Element ${id} text must be a string`);
    return {
      id, type: "text", xMm, yMm, text: element.text as string,
      fontSizeMm: positiveNumber(element.fontSizeMm, `Element ${id} fontSizeMm`),
      stretchX: positiveNumber(element.stretchX ?? 1, `Element ${id} stretchX`),
      fontFamily: String(element.fontFamily ?? "sans-serif"),
      fontWeight: fontChoice(element.fontWeight, ["normal", "bold"], `Element ${id} fontWeight`),
      fontStyle: fontChoice(element.fontStyle, ["normal", "italic"], `Element ${id} fontStyle`),
      layerId,
      ...transforms
    };
  }
  if (element.type === "rect") {
    return {
      id, type: "rect", xMm, yMm,
      widthMm: positiveNumber(element.widthMm, `Element ${id} widthMm`),
      heightMm: positiveNumber(element.heightMm, `Element ${id} heightMm`),
      layerId,
      ...transforms
    };
  }
  if (element.type === "ellipse") {
    return {
      id, type: "ellipse", xMm, yMm,
      widthMm: positiveNumber(element.widthMm, `Element ${id} widthMm`),
      heightMm: positiveNumber(element.heightMm, `Element ${id} heightMm`),
      layerId,
      ...transforms
    };
  }
  if (element.type === "line") {
    const widthMm = finiteNumber(element.widthMm, `Element ${id} widthMm`);
    const heightMm = finiteNumber(element.heightMm, `Element ${id} heightMm`);
    if (widthMm < 0 || heightMm < 0 || (widthMm === 0 && heightMm === 0)) {
      throw new RangeError(`Element ${id} line must have a positive length`);
    }
    return { id, type: "line", xMm, yMm, widthMm, heightMm, layerId, ...transforms };
  }
  if (element.type === "path") {
    if (typeof element.pathData !== "string" || !element.pathData.trim()) {
      throw new TypeError(`Element ${id} pathData must be a non-empty SVG path`);
    }
    if (element.pathData.length > 1_000_000) throw new RangeError(`Element ${id} pathData exceeds the 1000000 character limit`);
    let path;
    try {
      path = new SVGPathData(element.pathData);
    } catch (error) {
      throw new TypeError(`Element ${id} pathData is invalid: ${(error as Error).message}`, { cause: error });
    }
    const bounds = path.getBounds();
    if (![bounds.minX, bounds.minY, bounds.maxX, bounds.maxY].every(Number.isFinite)
      || bounds.minX < -1e9 || bounds.minY < -1e9 || bounds.maxX > 1e9 || bounds.maxY > 1e9) {
      throw new RangeError(`Element ${id} path coordinates must be finite and within ±1000000000 mm`);
    }
    const widthMm = positiveOrZero(element.widthMm ?? bounds.maxX - bounds.minX, `Element ${id} widthMm`);
    const heightMm = positiveOrZero(element.heightMm ?? bounds.maxY - bounds.minY, `Element ${id} heightMm`);
    if (widthMm === 0 && heightMm === 0) throw new RangeError(`Element ${id} path must have a positive width or height`);
    const powerPercent = element.powerPercent;
    if (powerPercent !== undefined
      && (typeof powerPercent !== "number" || !Number.isFinite(powerPercent) || powerPercent <= 0 || powerPercent > 100)) {
      throw new RangeError(`Element ${id} powerPercent must be greater than zero and at most 100`);
    }
    const color = element.color;
    if (color !== undefined && (typeof color !== "string" || !/^#[0-9a-f]{6}$/i.test(color))) {
      throw new RangeError(`Element ${id} color must be a six-digit hexadecimal color`);
    }
    const fillColorMode = element.fillColorMode;
    if (fillColorMode !== undefined && !["image", "layer", "none"].includes(fillColorMode as string)) {
      throw new RangeError(`Element ${id} has an unsupported fillColorMode`);
    }
    const strokeColorMode = element.strokeColorMode;
    if (strokeColorMode !== undefined && !["image", "layer", "none"].includes(strokeColorMode as string)) {
      throw new RangeError(`Element ${id} has an unsupported strokeColorMode`);
    }
    const strokeWidthMm = element.strokeWidthMm;
    if (strokeWidthMm !== undefined && (typeof strokeWidthMm !== "number" || !Number.isFinite(strokeWidthMm) || strokeWidthMm < 0)) {
      throw new RangeError(`Element ${id} strokeWidthMm must be a finite non-negative millimetre value`);
    }
    return {
      id, type: "path", xMm, yMm, widthMm, heightMm, pathData: element.pathData as string, layerId,
      ...(powerPercent === undefined ? {} : { powerPercent: powerPercent as number }),
      ...(color === undefined ? {} : { color: (color as string).toLowerCase() }),
      ...(fillColorMode === undefined ? {} : { fillColorMode: fillColorMode as PathColorMode }),
      ...(strokeColorMode === undefined ? {} : { strokeColorMode: strokeColorMode as PathColorMode }),
      ...(strokeWidthMm === undefined ? {} : { strokeWidthMm: strokeWidthMm as number }),
      ...transforms
    };
  }
  if (element.type === "image") {
    return {
      id, type: "image", xMm, yMm,
      widthMm: positiveNumber(element.widthMm, `Element ${id} widthMm`),
      heightMm: positiveNumber(element.heightMm, `Element ${id} heightMm`),
      imageDataUri: normalizeImageDataUri(element.imageDataUri, id),
      preserveAspectRatio: normalizeImageAspect(element.preserveAspectRatio, id),
      layerId,
      ...transforms
    };
  }
  if (element.type === "svg-image") {
    return {
      id, type: "svg-image", xMm, yMm,
      widthMm: positiveNumber(element.widthMm, `Element ${id} widthMm`),
      heightMm: positiveNumber(element.heightMm, `Element ${id} heightMm`),
      svgDataUri: normalizeSvgDataUri(element.svgDataUri, id),
      layerId,
      ...transforms
    };
  }
  throw new RangeError(`Element ${id} has unsupported type: ${element.type}`);
}

function positiveOrZero(value: unknown, label: string): number {
  const number = finiteNumber(value, label);
  if (number < 0) throw new RangeError(`${label} must not be negative`);
  return number;
}

export function unlockedElementIds(documentModel: DocumentModel): string[] {
  const locked = new Set(documentModel.layers.filter((layer) => layer.locked).map((layer) => layer.id));
  return documentModel.elements.filter((element) => !locked.has(element.layerId)).map((element) => element.id);
}

export function createDocument(input: DocumentInput = {}): DocumentModel {
  const widthMm = positiveNumber(input.widthMm ?? 100, "widthMm");
  const heightMm = positiveNumber(input.heightMm ?? 100, "heightMm");
  const elements = input.elements ?? [];
  if (!Array.isArray(elements)) throw new CommBurnTypeError("document.invalidElements", {}, { message: "elements must be an array" });
  const layers = normalizeLayers(input.layers ?? [DEFAULT_LAYER]);
  const layerIds = new Set(layers.map((layer) => layer.id));
  const normalizedElements = elements.map((element, index) => normalizeElement(element, index, layers[0].id));
  const ids = new Set<string>();
  for (const element of normalizedElements) {
    if (!element.id.trim()) throw new CommBurnRangeError("document.emptyId", {}, { message: "Object ids must not be empty" });
    if (ids.has(element.id)) throw new CommBurnRangeError("document.duplicateId", { id: element.id }, { message: `Duplicate object id: ${element.id}` });
    if (!layerIds.has(element.layerId)) {
      throw new RangeError(`Element ${element.id} references unknown layer: ${element.layerId}`);
    }
    ids.add(element.id);
  }
  return { widthMm, heightMm, origin: normalizeOrigin(input.origin), layers, elements: normalizedElements };
}

export function mapDocumentPoint(document: DocumentModel, xMm: number, yMm: number): PointMm & { flipX: boolean; flipY: boolean } {
  const frame = machineFrame(document);
  const flipX = frame.xDirection < 0;
  const flipY = frame.yDirection < 0;
  return {
    xMm: flipX ? document.widthMm - xMm : xMm,
    yMm: flipY ? document.heightMm - yMm : yMm,
    flipX,
    flipY
  };
}

function normalizeZero(value: number): number {
  return Object.is(value, -0) ? 0 : value;
}

// Horizontal and vertical position of a named point; "center" on an axis means the middle of that axis.
function pointAxes(point: OriginPoint): { horizontal: "left" | "right" | "center"; vertical: "top" | "bottom" | "center" } {
  return {
    horizontal: point.includes("left") ? "left" : point.includes("right") ? "right" : "center",
    vertical: point.includes("top") ? "top" : point.includes("bottom") ? "bottom" : "center"
  };
}

// The single machine reference. Its origin is the chosen point of the stage; +X and +Y point into the bed
// (away from that edge; centred axes point toward the top/left), so jobs use the origin's side of the bed.
// flipX/flipY reverse an axis only.
export function machineFrame(document: DocumentModel): MachineFrame {
  const { horizontal, vertical } = pointAxes(document.origin.corner);
  // A reversed axis puts machine zero on the opposite edge, so a bed edge origin spans [0, width] x [0, height].
  const reversedX = (horizontal === "right") !== Boolean(document.origin.flipX);
  const reversedY = (vertical === "bottom") !== Boolean(document.origin.flipY);
  return {
    originMm: {
      xMm: horizontal === "center" ? document.widthMm / 2 : reversedX ? document.widthMm : 0,
      yMm: vertical === "center" ? document.heightMm / 2 : reversedY ? document.heightMm : 0
    },
    xDirection: reversedX ? -1 : 1,
    yDirection: reversedY ? -1 : 1
  };
}

export function stageToMachine(frame: MachineFrame, xMm: number, yMm: number): PointMm {
  return {
    xMm: normalizeZero(frame.xDirection * (xMm - frame.originMm.xMm)),
    yMm: normalizeZero(frame.yDirection * (yMm - frame.originMm.yMm))
  };
}

export function machineToStage(frame: MachineFrame, xMm: number, yMm: number): PointMm {
  return {
    xMm: normalizeZero(frame.originMm.xMm + frame.xDirection * xMm),
    yMm: normalizeZero(frame.originMm.yMm + frame.yDirection * yMm)
  };
}

export function mapMachinePoint(document: DocumentModel, xMm: number, yMm: number): PointMm & { flipX: boolean; flipY: boolean } {
  const frame = machineFrame(document);
  return { ...stageToMachine(frame, xMm, yMm), flipX: frame.xDirection < 0, flipY: frame.yDirection < 0 };
}

function unmapMachinePoint(document: DocumentModel, xMm: number, yMm: number): PointMm {
  return machineToStage(machineFrame(document), xMm, yMm);
}

// Text stretch is applied in the unrotated frame, before rotation and skew, matching the outline conversion.
function transformAttribute(element: ElementTransform, centerX: number, centerY: number, stretchX = 1): string {
  const { rotationDeg, skewXDeg, skewYDeg } = element;
  if (rotationDeg === 0 && skewXDeg === 0 && skewYDeg === 0 && stretchX === 1) return "";
  const stretch = stretchX === 1 ? "" : ` scale(${stretchX} 1)`;
  return ` transform="translate(${centerX} ${centerY}) rotate(${rotationDeg}) skewX(${skewXDeg}) skewY(${skewYDeg})${stretch} translate(${-centerX} ${-centerY})"`;
}

// One visual language for every vector object, driven only by the layer operation:
// fill = solid, engrave = solid outline, cut = dashed outline. The object itself never changes.
function operationLook(layer: Layer, widthMm = 0.2): string {
  if (layer.operation === "fill") return `fill="${layer.color}" stroke="none"`;
  const dash = layer.operation === "cut"
    ? ` stroke-dasharray="${Math.max(2, widthMm * 3)} ${Math.max(1, widthMm * 1.5)}"`
    : "";
  return `fill="none" stroke="${layer.color}" stroke-width="${widthMm}"${dash}`;
}

// The SVG export mirrors the stage (top-left, no flips), so origin and axis settings only affect G-code.
const STAGE_ORIGIN: DocumentOrigin = { corner: "top-left", flipX: false, flipY: false };

export function renderSvg(input: DocumentInput): string {
  const document = createDocument({ ...input, origin: STAGE_ORIGIN });
  const nodesByLayer = new Map<string, string[]>(document.layers.map((layer): [string, string[]] => [layer.id, []]));
  for (const element of document.elements) {
    const layer = document.layers.find((candidate) => candidate.id === element.layerId);
    if (!layer.visible) continue;
    const point = mapDocumentPoint(document, element.xMm, element.yMm);
    const fill = layer.operation === "fill" ? layer.color : "none";
    if (element.type === "text") {
      const transform = transformAttribute(element, point.xMm, point.yMm, element.stretchX);
      const lines = element.text.normalize("NFC").replace(/\r\n?/g, "\n").replaceAll("\t", "    ").split("\n");
      const lineHeight = element.fontSizeMm * 1.2;
      const spans = lines.map((line, index) => `<tspan x="${point.xMm}" y="${point.yMm + index * lineHeight}">${escapeXml(line)}</tspan>`).join("");
      const fontStyleAttributes = `${element.fontWeight === "bold" ? ' font-weight="bold"' : ""}${element.fontStyle === "italic" ? ' font-style="italic"' : ""}`;
      nodesByLayer.get(layer.id).push(`<text id="${escapeXml(element.id)}" font-family="${escapeXml(element.fontFamily ?? "sans-serif")}"${fontStyleAttributes} font-size="${element.fontSizeMm}" font-kerning="none" font-variant-ligatures="none" xml:space="preserve" ${operationLook(layer)}${transform}>${spans}</text>`);
      continue;
    }
    const xMm = point.flipX ? point.xMm - element.widthMm : point.xMm;
    const yMm = point.flipY ? point.yMm - element.heightMm : point.yMm;
    if (element.type === "line") {
      const endPoint = mapDocumentPoint(document, element.xMm + element.widthMm, element.yMm + element.heightMm);
      const transform = transformAttribute(element, (point.xMm + endPoint.xMm) / 2, (point.yMm + endPoint.yMm) / 2);
      nodesByLayer.get(layer.id).push(`<line id="${escapeXml(element.id)}" x1="${point.xMm}" y1="${point.yMm}" x2="${endPoint.xMm}" y2="${endPoint.yMm}" ${operationLook({ ...layer, operation: layer.operation === "fill" ? "engrave" : layer.operation })}${transform}/>`);
      continue;
    }
    const centerX = xMm + element.widthMm / 2;
    const centerY = yMm + element.heightMm / 2;
    const transform = transformAttribute(element, centerX, centerY);
    if (element.type === "ellipse") {
      nodesByLayer.get(layer.id).push(`<ellipse id="${escapeXml(element.id)}" cx="${centerX}" cy="${centerY}" rx="${element.widthMm / 2}" ry="${element.heightMm / 2}" ${operationLook(layer)}${transform}/>`);
      continue;
    }
    if (element.type === "path") {
      const sourcePath = new SVGPathData(element.pathData);
      const bounds = sourcePath.getBounds();
      const sourceWidth = bounds.maxX - bounds.minX;
      const sourceHeight = bounds.maxY - bounds.minY;
      const path = new SVGPathData(element.pathData)
        .translate(-bounds.minX, -bounds.minY)
        .scale(sourceWidth ? element.widthMm / sourceWidth : 1, sourceHeight ? element.heightMm / sourceHeight : 1)
        .scale(point.flipX ? -1 : 1, point.flipY ? -1 : 1)
        .translate(point.flipX ? document.widthMm - element.xMm : element.xMm,
          point.flipY ? document.heightMm - element.yMm : element.yMm);
      const pathTransform = transformAttribute(element, point.xMm - (point.flipX ? element.widthMm / 2 : -element.widthMm / 2),
        point.yMm - (point.flipY ? element.heightMm / 2 : -element.heightMm / 2));
      const power = element.powerPercent === undefined ? "" : ` data-power-percent="${element.powerPercent}"`;
      const layerColored = element.fillColorMode === "layer" || element.strokeColorMode === "layer";
      const machineFaithful = element.fillColorMode !== "image" && element.strokeColorMode !== "image"
        && (layerColored || element.color === undefined);
      if (machineFaithful) {
        const noModes = element.fillColorMode === undefined && element.strokeColorMode === undefined;
        const fillIntent = noModes || element.fillColorMode === "layer";
        const strokeIntent = !noModes && element.strokeColorMode === "layer";
        const isFill = layer.operation === "fill";
        const fillOn = fillIntent && isFill;
        const strokeOn = noModes ? !isFill : strokeIntent ? !(fillIntent && isFill) : fillIntent && !isFill;
        const width = 0.2;
        const look = strokeOn
          ? operationLook({ ...layer, operation: isFill ? "engrave" : layer.operation }, width)
          : `fill="${fillOn ? layer.color : "none"}" stroke="none"`;
        const paint = strokeOn && fillOn ? look.replace('fill="none"', `fill="${layer.color}"`) : look;
        nodesByLayer.get(layer.id).push(`<path id="${escapeXml(element.id)}" d="${escapeXml(path.encode())}" ${paint}${power}${pathTransform}/>`);
        continue;
      }
      const pathFill = element.fillColorMode === "none"
        ? "none"
        : element.fillColorMode === "layer"
          ? fill
          : element.color ?? fill;
      const pathStroke = element.strokeColorMode === "none"
        ? "none"
        : element.strokeColorMode === "image"
          ? element.color ?? layer.color
          : element.strokeColorMode === "layer"
            ? layer.color
            : element.color ? "none" : layer.color;
      const strokeWidth = element.strokeWidthMm === undefined ? "" : ` stroke-width="${element.strokeWidthMm}"`;
      nodesByLayer.get(layer.id).push(`<path id="${escapeXml(element.id)}" d="${escapeXml(path.encode())}" fill="${pathFill}" stroke="${pathStroke}"${strokeWidth}${power}${pathTransform}/>`);
      continue;
    }
    if (element.type === "image") {
      nodesByLayer.get(layer.id).push(`<image id="${escapeXml(element.id)}" x="${xMm}" y="${yMm}" width="${element.widthMm}" height="${element.heightMm}" href="${escapeXml(element.imageDataUri)}" preserveAspectRatio="${element.preserveAspectRatio}"${transform}/>`);
      continue;
    }
    if (element.type === "svg-image") {
      nodesByLayer.get(layer.id).push(`<image id="${escapeXml(element.id)}" x="${xMm}" y="${yMm}" width="${element.widthMm}" height="${element.heightMm}" href="${escapeXml(element.svgDataUri)}" preserveAspectRatio="xMidYMid meet"${transform}/>`);
      continue;
    }
    nodesByLayer.get(layer.id).push(`<rect id="${escapeXml(element.id)}" x="${xMm}" y="${yMm}" width="${element.widthMm}" height="${element.heightMm}" ${operationLook(layer)}${transform}/>`);
  }
  const layerGroups = document.layers.map((layer) =>
    `<g data-layer-id="${escapeXml(layer.id)}" data-layer-name="${escapeXml(layer.name)}" data-operation="${layer.operation}" data-color="${layer.color}" data-feed-mm-per-minute="${layer.feedMmPerMinute}" data-power-percent="${layer.powerPercent}" data-passes="${layer.passes}" data-fill-spacing-mm="${layer.fillSpacingMm}" data-fill-algorithm="${layer.fillAlgorithm}" data-object-order="${layer.objectOrder}" data-enabled="${layer.enabled}" data-visible="${layer.visible}" data-locked="${layer.locked}">${nodesByLayer.get(layer.id).join("\n")}</g>`
  );

  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" data-commburn-version="1" width="${document.widthMm}mm" height="${document.heightMm}mm" viewBox="0 0 ${document.widthMm} ${document.heightMm}">`,
    `<g fill="#172033" stroke-linecap="round" stroke-linejoin="round">`,
    ...layerGroups,
    `</g>`,
    `</svg>`,
    ``
  ].join("\n");
}

function distanceBetween(start: PointMm, end: PointMm): number {
  return Math.hypot(end.xMm - start.xMm, end.yMm - start.yMm);
}

function mapPoints(document: DocumentModel, points: PointTuple[]): PointMm[] {
  return points.map(([xMm, yMm]) => mapMachinePoint(document, xMm, yMm));
}

// Curves are split until their control points lie within this chord error (mm), so long smooth arcs get long segments.
const CURVE_TOLERANCE_MM = 0.02;

function distanceToLine(point: PointTuple, start: PointTuple, end: PointTuple): number {
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  const length = Math.hypot(dx, dy);
  if (length === 0) return Math.hypot(point[0] - start[0], point[1] - start[1]);
  return Math.abs((point[0] - start[0]) * dy - (point[1] - start[1]) * dx) / length;
}

function flattenCubic(p0: PointTuple, p1: PointTuple, p2: PointTuple, p3: PointTuple, out: PointTuple[], depth = 0): void {
  const flat = Math.max(distanceToLine(p1, p0, p3), distanceToLine(p2, p0, p3)) <= CURVE_TOLERANCE_MM;
  if (flat || depth >= 16) {
    out.push(p3);
    return;
  }
  const middle = (a: PointTuple, b: PointTuple): PointTuple => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const p01 = middle(p0, p1);
  const p12 = middle(p1, p2);
  const p23 = middle(p2, p3);
  const p012 = middle(p01, p12);
  const p123 = middle(p12, p23);
  const mid = middle(p012, p123);
  flattenCubic(p0, p01, p012, mid, out, depth + 1);
  flattenCubic(mid, p123, p23, p3, out, depth + 1);
}

// Parsing path data dominates job planning on large drawings, and it is repeated on every marker refresh.
type ParsedVectorPath = {
  bounds: ReturnType<SVGPathData["getBounds"]>;
  commands: SVGPathData["commands"];
};

const parsedVectorPathCache = new Map<string, ParsedVectorPath>();
const PARSED_VECTOR_PATH_CACHE_LIMIT = 4096;

function parsedVectorPath(pathData: string): ParsedVectorPath {
  let entry = parsedVectorPathCache.get(pathData);
  if (!entry) {
    const source = new SVGPathData(pathData);
    const bounds = source.getBounds();
    const commands = source.toAbs().normalizeHVZ().normalizeST().qtToC().aToC().commands;
    entry = { bounds, commands };
    if (parsedVectorPathCache.size >= PARSED_VECTOR_PATH_CACHE_LIMIT) parsedVectorPathCache.clear();
    parsedVectorPathCache.set(pathData, entry);
  }
  return entry;
}

function flattenVectorPath(element: PathGeometryElement): PointTuple[][] {
  const { bounds, commands } = parsedVectorPath(element.pathData);
  const scaleX = bounds.maxX === bounds.minX ? 1 : element.widthMm / (bounds.maxX - bounds.minX);
  const scaleY = bounds.maxY === bounds.minY ? 1 : element.heightMm / (bounds.maxY - bounds.minY);
  const paths: PointTuple[][] = [];
  let points: PointTuple[] | null = null;
  let current: PointTuple | null = null;
  let subpathStart: PointTuple | null = null;
  const toDocumentPoint = ([x, y]: PointTuple): PointTuple => [
    element.xMm + (x - bounds.minX) * scaleX,
    element.yMm + (y - bounds.minY) * scaleY
  ];
  for (const command of commands) {
    if (command.type === SVGPathData.MOVE_TO) {
      if (points?.length > 1) paths.push(points);
      current = [command.x, command.y];
      subpathStart = current;
      points = [toDocumentPoint(current)];
    } else if (command.type === SVGPathData.LINE_TO) {
      if (!points) throw new RangeError(`Path ${element.id} must start with a move command`);
      current = [command.x, command.y];
      points.push(toDocumentPoint(current));
    } else if (command.type === SVGPathData.CURVE_TO) {
      if (!points || !current) throw new RangeError(`Path ${element.id} must start with a move command`);
      const control1: PointTuple = [command.x1, command.y1];
      const control2: PointTuple = [command.x2, command.y2];
      const end: PointTuple = [command.x, command.y];
      flattenCubic(toDocumentPoint(current), toDocumentPoint(control1), toDocumentPoint(control2), toDocumentPoint(end), points);
      current = end;
    } else if (command.type === SVGPathData.CLOSE_PATH) {
      if (points?.length > 1 && (current[0] !== subpathStart[0] || current[1] !== subpathStart[1])) {
        points.push(toDocumentPoint(subpathStart));
      }
      if (points?.length > 1) paths.push(points);
      points = null;
      current = null;
      subpathStart = null;
    } else {
      throw new RangeError(`Path ${element.id} has unsupported geometry for GRBL output`);
    }
  }
  if (points?.length > 1) paths.push(points);
  // Subpaths whose points all coincide (e.g. a glyph contour of "M x y Z") have no area and would fail fill.
  // Repeated points produce zero-length G1 moves that waste planner blocks.
  const withoutRepeats = (path: PointTuple[]): PointTuple[] => path.filter(([x, y], index) => index === 0 || x !== path[index - 1][0] || y !== path[index - 1][1]);
  const areaPaths = paths.map(withoutRepeats).filter((path) => path.some(([x, y]) => x !== path[0][0] || y !== path[0][1]));
  if (areaPaths.flat().length > 100000) {
    throw new RangeError(`O caminho ${element.id} excede 100.000 segmentos GRBL; simplifique a geometria antes de gerar a prévia.`);
  }
  return areaPaths;
}

function fillPaths(element: SizedBoxElement, algorithm: FillAlgorithm, spacingMm: number): PointTuple[][] {
  const horizontal: PointTuple[][] = [];
  const vertical: PointTuple[][] = [];
  const rowCount = Math.floor(element.heightMm / spacingMm) + 1;
  const columnCount = Math.floor(element.widthMm / spacingMm) + 1;
  const usesHorizontal = ["horizontal-serpentine", "horizontal-unidirectional", "crosshatch"].includes(algorithm);
  const usesVertical = ["vertical-serpentine", "vertical-unidirectional", "crosshatch"].includes(algorithm);
  if ((usesHorizontal && rowCount > 50000) || (usesVertical && columnCount > 50000)
    || ((usesHorizontal ? rowCount : 0) + (usesVertical ? columnCount : 0)) > 50000) {
    throw new RangeError(`O preenchimento de ${element.id} excede 50.000 linhas de varredura; aumente o espaçamento.`);
  }
  if (usesHorizontal) {
    for (let row = 0; row < rowCount; row += 1) {
      const yMm = Math.min(element.yMm + row * spacingMm, element.yMm + element.heightMm);
      const reverse = algorithm !== "horizontal-unidirectional" && row % 2 === 1;
      horizontal.push(reverse
        ? [[element.xMm + element.widthMm, yMm], [element.xMm, yMm]]
        : [[element.xMm, yMm], [element.xMm + element.widthMm, yMm]]);
    }
  }
  if (usesVertical) {
    for (let column = 0; column < columnCount; column += 1) {
      const xMm = Math.min(element.xMm + column * spacingMm, element.xMm + element.widthMm);
      const reverse = algorithm !== "vertical-unidirectional" && column % 2 === 1;
      vertical.push(reverse
        ? [[xMm, element.yMm + element.heightMm], [xMm, element.yMm]]
        : [[xMm, element.yMm], [xMm, element.yMm + element.heightMm]]);
    }
  }
  return [...horizontal, ...vertical];
}

type DiagonalFillAlgorithm = "diagonal-serpentine" | "diagonal-crosshatch";

// Scan angles in degrees for the diagonal fill algorithms; the other fill
// algorithms have no entry.
const DIAGONAL_FILL_ANGLES: Readonly<Partial<Record<FillAlgorithm, readonly number[]>>> = Object.freeze({
  "diagonal-serpentine": [45],
  "diagonal-crosshatch": [45, -45]
});

// Diagonal fills rotate the shape, scan it horizontally, then rotate the routes back.
function diagonalFillPaths(element: SizedBoxElement, polygons: PointTuple[][], algorithm: DiagonalFillAlgorithm, spacingMm: number): PointTuple[][] {
  const routes: PointTuple[][] = [];
  for (const degrees of DIAGONAL_FILL_ANGLES[algorithm]) {
    const radians = degrees * Math.PI / 180;
    const cos = Math.cos(radians);
    const sin = Math.sin(radians);
    const rotated = polygons.map((points) => points.map(([x, y]): PointTuple => [x * cos + y * sin, -x * sin + y * cos]));
    const flat = rotated.flat();
    const minX = Math.min(...flat.map((point) => point[0]));
    const minY = Math.min(...flat.map((point) => point[1]));
    const scanned = fillVectorPaths({
      id: element.id,
      xMm: minX,
      yMm: minY,
      widthMm: Math.max(...flat.map((point) => point[0])) - minX,
      heightMm: Math.max(...flat.map((point) => point[1])) - minY
    }, "horizontal-serpentine", spacingMm, rotated);
    for (const route of scanned) routes.push(route.map(([x, y]): PointTuple => [x * cos - y * sin, x * sin + y * cos]));
  }
  return routes;
}

function fillVectorPaths(element: SizedBoxElement & { pathData?: string }, algorithm: FillAlgorithm, spacingMm: number, polygonsOverride?: PointTuple[][]): PointTuple[][] {
  // SVG fills implicitly close open subpaths; scanline intersections handle zero-area geometry.
  const polygons = (polygonsOverride ?? flattenVectorPath(element as PathGeometryElement))
    .map((points) => {
      const first = points[0];
      const last = points.at(-1);
      return first && last && (first[0] !== last[0] || first[1] !== last[1]) ? [...points, first] : points;
    })
    .filter((points) => points.length >= 4);
  if (!polygons.length) return [];
  if (DIAGONAL_FILL_ANGLES[algorithm]) return diagonalFillPaths(element, polygons, algorithm as DiagonalFillAlgorithm, spacingMm);
  const rowCount = Math.floor(element.heightMm / spacingMm) + 1;
  const columnCount = Math.floor(element.widthMm / spacingMm) + 1;
  const usesHorizontal = ["horizontal-serpentine", "horizontal-unidirectional", "crosshatch"].includes(algorithm);
  const usesVertical = ["vertical-serpentine", "vertical-unidirectional", "crosshatch"].includes(algorithm);
  if ((usesHorizontal && rowCount > 50000) || (usesVertical && columnCount > 50000)
    || ((usesHorizontal ? rowCount : 0) + (usesVertical ? columnCount : 0)) > 50000) {
    throw new RangeError(`O preenchimento de ${element.id} excede 50.000 linhas de varredura; aumente o espaçamento.`);
  }

  const visitScanlines = (fixedAxis: 0 | 1, originMm: number, lengthMm: number, count: number, visit: (line: number, coordinate: number, spans: [number, number][]) => void): void => {
    const varyingAxis = 1 - fixedAxis;
    type ScanEdge = { start: PointTuple; end: PointTuple; startFixed: number; endFixed: number };
    const starts: ScanEdge[][] = Array.from({ length: count }, () => []);
    const stops: ScanEdge[][] = Array.from({ length: count + 1 }, () => []);
    const coordinateAt = (index: number): number => Math.min(originMm + index * spacingMm, originMm + lengthMm);
    const firstLineAtOrAbove = (value: number): number => {
      let low = 0;
      let high = count;
      while (low < high) {
        const middle = Math.floor((low + high) / 2);
        if (coordinateAt(middle) < value) low = middle + 1;
        else high = middle;
      }
      return low;
    };

    for (const polygon of polygons) {
      for (let index = 1; index < polygon.length; index += 1) {
        const start = polygon[index - 1];
        const end = polygon[index];
        const startFixed = start[fixedAxis];
        const endFixed = end[fixedAxis];
        if (startFixed === endFixed) continue;
        const first = firstLineAtOrAbove(Math.min(startFixed, endFixed));
        const afterLast = firstLineAtOrAbove(Math.max(startFixed, endFixed));
        if (first >= afterLast || first >= count) continue;
        const edge = { start, end, startFixed, endFixed };
        starts[first].push(edge);
        stops[Math.min(afterLast, count)].push(edge);
      }
    }

    const activeEdges = new Set<ScanEdge>();
    for (let line = 0; line < count; line += 1) {
      for (const edge of stops[line]) activeEdges.delete(edge);
      for (const edge of starts[line]) activeEdges.add(edge);
      const coordinate = coordinateAt(line);
      const intersections: number[] = [];
      for (const edge of activeEdges) {
        if ((edge.startFixed <= coordinate && edge.endFixed > coordinate)
          || (edge.endFixed <= coordinate && edge.startFixed > coordinate)) {
          const ratio = (coordinate - edge.startFixed) / (edge.endFixed - edge.startFixed);
          intersections.push(edge.start[varyingAxis] + ratio * (edge.end[varyingAxis] - edge.start[varyingAxis]));
        }
      }
      intersections.sort((left, right) => left - right);
      if (intersections.length % 2 !== 0) {
        throw new RangeError(`Path ${element.id} has invalid fill geometry`);
      }
      const spans: [number, number][] = [];
      for (let index = 0; index < intersections.length; index += 2) {
        if (intersections[index + 1] - intersections[index] > 1e-9) {
          spans.push([intersections[index], intersections[index + 1]]);
        }
      }
      visit(line, coordinate, spans);
    }
  };

  const paths: PointTuple[][] = [];
  const appendSpans = (fixedAxis: 0 | 1, coordinate: number, spans: [number, number][], reverse: boolean): void => {
    if (reverse) spans.reverse();
    for (const [start, end] of spans) {
      paths.push(fixedAxis === 1
        ? reverse ? [[end, coordinate], [start, coordinate]] : [[start, coordinate], [end, coordinate]]
        : reverse ? [[coordinate, end], [coordinate, start]] : [[coordinate, start], [coordinate, end]]);
      if (paths.length > 100000) {
        throw new RangeError(`O preenchimento de ${element.id} excede 100.000 trajetórias; aumente o espaçamento ou simplifique a geometria.`);
      }
    }
  };
  if (usesHorizontal) {
    visitScanlines(1, element.yMm, element.heightMm, rowCount, (row, yMm, spans) => {
      const reverse = algorithm !== "horizontal-unidirectional" && row % 2 === 1;
      appendSpans(1, yMm, spans, reverse);
    });
  }
  if (usesVertical) {
    visitScanlines(0, element.xMm, element.widthMm, columnCount, (column, xMm, spans) => {
      const reverse = algorithm !== "vertical-unidirectional" && column % 2 === 1;
      appendSpans(0, xMm, spans, reverse);
    });
  }
  return paths;
}

// Mirrors the SVG transform (rotate, skewX, skewY around the object centre) in document space,
// before mapping to machine coordinates, so rotation never reverses with the origin or axis inversions.
function transformDocumentPoints(element: DocumentElement, points: PointTuple[]): PointTuple[] {
  const { rotationDeg, skewXDeg, skewYDeg } = element;
  if (rotationDeg === 0 && skewXDeg === 0 && skewYDeg === 0) return points;
  const centerX = element.type === "text" ? element.xMm : element.xMm + element.widthMm / 2;
  const centerY = element.type === "text" ? element.yMm : element.yMm + element.heightMm / 2;
  const radians = rotationDeg * Math.PI / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const tanX = Math.tan(skewXDeg * Math.PI / 180);
  const tanY = Math.tan(skewYDeg * Math.PI / 180);
  return points.map(([x, y]): PointTuple => {
    const x0 = x - centerX;
    const y0 = y - centerY;
    // skewX(a) skewY(b): x' = x + tan(a) y ; y' = tan(b) x' + y
    const sx = x0 + tanX * y0;
    const sy = tanY * sx + y0;
    return [Number((centerX + cos * sx - sin * sy).toFixed(6)), Number((centerY + sin * sx + cos * sy).toFixed(6))];
  });
}

function inverseTransformDocumentPoint(element: DocumentElement, x: number, y: number): PointTuple {
  const { rotationDeg, skewXDeg, skewYDeg } = element;
  const centerX = element.type === "text" ? element.xMm : element.xMm + element.widthMm / 2;
  const centerY = element.type === "text" ? element.yMm : element.yMm + element.heightMm / 2;
  const radians = -rotationDeg * Math.PI / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const rotatedX = x - centerX;
  const rotatedY = y - centerY;
  const sx = cos * rotatedX - sin * rotatedY;
  const sy = sin * rotatedX + cos * rotatedY;
  const tanY = Math.tan(skewYDeg * Math.PI / 180);
  const y0 = sy - tanY * sx;
  const x0 = sx - Math.tan(skewXDeg * Math.PI / 180) * y0;
  return [centerX + x0, centerY + y0] as PointTuple;
}

function boundsOfPolygons(polygons: PointTuple[][]): { minXMm: number; minYMm: number; maxXMm: number; maxYMm: number } {
  let minXMm = Infinity;
  let minYMm = Infinity;
  let maxXMm = -Infinity;
  let maxYMm = -Infinity;
  for (const polygon of polygons) for (const [x, y] of polygon) {
    minXMm = Math.min(minXMm, x);
    minYMm = Math.min(minYMm, y);
    maxXMm = Math.max(maxXMm, x);
    maxYMm = Math.max(maxYMm, y);
  }
  return { minXMm, minYMm, maxXMm, maxYMm };
}

function rasterScanLines(levels: Uint8Array, widthPx: number, heightPx: number, vertical: boolean): { index: number; runs: ReturnType<typeof rasterRowRuns> }[] {
  if (!vertical) {
    return Array.from({ length: heightPx }, (_, row) => ({ index: row, runs: rasterRowRuns(levels, widthPx, row) }));
  }
  const transposed = new (levels.constructor as Uint8ArrayConstructor)(levels.length);
  for (let y = 0; y < heightPx; y += 1) {
    for (let x = 0; x < widthPx; x += 1) transposed[x * heightPx + y] = levels[y * widthPx + x];
  }
  return Array.from({ length: widthPx }, (_, column) => ({ index: column, runs: rasterRowRuns(transposed, heightPx, column) }));
}

function createImageWorkPaths(document: DocumentModel, layer: Layer, element: ImageElement, raster: EncodedRaster, mode: RasterMode): DraftWorkPath[] {
  if (["inset", "squares", "zigzag", "hilbert"].includes(layer.fillAlgorithm)) {
    throw new CommBurnRangeError("grbl.unsupportedRasterPattern", { id: element.id }, {
      message: `Fill pattern is not supported for raster image ${element.id}`
    });
  }
  const decoded = decodeRaster(element.id, raster);
  const { levels, maxLevel } = rasterLevels(decoded, mode);
  const vertical = layer.fillAlgorithm?.startsWith("vertical") === true;
  const unidirectional = layer.fillAlgorithm?.endsWith("unidirectional") === true;
  let scanLevels = levels;
  let scanWidth = decoded.widthPx;
  let scanHeight = decoded.heightPx;
  let scanX = element.xMm;
  let scanY = element.yMm;
  let scanPixelWidth = element.widthMm / decoded.widthPx;
  let scanPixelHeight = element.heightMm / decoded.heightPx;
  if (element.rotationDeg !== 0 || element.skewXDeg !== 0 || element.skewYDeg !== 0) {
    const corners = transformDocumentPoints(element, [
      [element.xMm, element.yMm],
      [element.xMm + element.widthMm, element.yMm],
      [element.xMm + element.widthMm, element.yMm + element.heightMm],
      [element.xMm, element.yMm + element.heightMm]
    ]);
    const bounds = boundsOfPolygons([corners]);
    scanX = bounds.minXMm;
    scanY = bounds.minYMm;
    scanWidth = Math.max(1, Math.ceil((bounds.maxXMm - bounds.minXMm) / Math.min(scanPixelWidth, scanPixelHeight)));
    scanHeight = Math.max(1, Math.ceil((bounds.maxYMm - bounds.minYMm) / Math.min(scanPixelWidth, scanPixelHeight)));
    if (scanWidth * scanHeight > RASTER_MAX_PIXELS) {
      throw new CommBurnRangeError("grbl.invalidRaster", { id: element.id }, {
        message: `Transformed raster for ${element.id} exceeds the supported pixel limit`
      });
    }
    scanPixelWidth = (bounds.maxXMm - bounds.minXMm) / scanWidth;
    scanPixelHeight = (bounds.maxYMm - bounds.minYMm) / scanHeight;
    scanLevels = new Uint8Array(scanWidth * scanHeight);
    for (let row = 0; row < scanHeight; row += 1) {
      for (let column = 0; column < scanWidth; column += 1) {
        const xMm = scanX + (column + 0.5) * scanPixelWidth;
        const yMm = scanY + (row + 0.5) * scanPixelHeight;
        const [sourceX, sourceY] = inverseTransformDocumentPoint(element, xMm, yMm);
        const sourceColumn = Math.floor((sourceX - element.xMm) / (element.widthMm / decoded.widthPx));
        const sourceRow = Math.floor((sourceY - element.yMm) / (element.heightMm / decoded.heightPx));
        if (sourceColumn >= 0 && sourceColumn < decoded.widthPx && sourceRow >= 0 && sourceRow < decoded.heightPx) {
          scanLevels[row * scanWidth + column] = levels[sourceRow * decoded.widthPx + sourceColumn];
        }
      }
    }
  }
  const lines = rasterScanLines(scanLevels, scanWidth, scanHeight, vertical);
  const workPaths: DraftWorkPath[] = [];
  for (let pass = 1; pass <= layer.passes; pass += 1) {
    for (const { index, runs } of lines) {
      if (runs.length === 0) continue;
      const reversed = !unidirectional && index % 2 === 1;
      const ordered = reversed ? runs.map(({ fromPx, toPx, level }) => ({ fromPx: toPx, toPx: fromPx, level })).reverse() : runs;
      const toMm = (px: number): PointTuple => vertical
        ? [scanX + (index + 0.5) * scanPixelWidth, scanY + px * scanPixelHeight]
        : [scanX + px * scanPixelWidth, scanY + (index + 0.5) * scanPixelHeight];
      const boundaries = [ordered[0].fromPx, ...ordered.map(({ toPx }) => toPx)].map(toMm);
      workPaths.push({
        kind: "work",
        elementId: element.id,
        layerId: layer.id,
        operation: "fill",
        algorithm: "raster",
        pass,
        powerPercent: 0,
        segmentPowerFractions: ordered.map(({ level }) => level / maxLevel),
        points: mapPoints(document, scanLevels === levels ? transformDocumentPoints(element, boundaries) : boundaries)
      });
    }
  }
  return workPaths;
}


function createElementWorkPaths(document: DocumentModel, layer: Layer, element: DocumentElement & { powerPercent?: number }): DraftWorkPath[] {
  // Text is replaced by its outline path below; every other element that
  // reaches here already carries a metric box.
  let geometryElement: SizedBoxElement & ElementTransform & { type: string; pathData?: string } = element as SizedBoxElement & ElementTransform & { type: string; pathData?: string };
  if (element.type === "text") {
    const pathData = createTextOutlinePathData(element);
    if (!pathData) return [];
    const bounds = new SVGPathData(pathData).getBounds();
    geometryElement = {
      ...element,
      type: "path",
      pathData,
      xMm: bounds.minX,
      yMm: bounds.minY,
      widthMm: bounds.maxX - bounds.minX,
      heightMm: bounds.maxY - bounds.minY
    };
  }
  const outline: PointTuple[] = [
    [geometryElement.xMm, geometryElement.yMm],
    [geometryElement.xMm + geometryElement.widthMm, geometryElement.yMm],
    [geometryElement.xMm + geometryElement.widthMm, geometryElement.yMm + geometryElement.heightMm],
    [geometryElement.xMm, geometryElement.yMm + geometryElement.heightMm],
    [geometryElement.xMm, geometryElement.yMm]
  ];
  const documentAxisFill = layer.operation === "fill"
    && (element.rotationDeg !== 0 || element.skewXDeg !== 0 || element.skewYDeg !== 0)
    && !["inset", "squares", "zigzag", "hilbert"].includes(layer.fillAlgorithm);
  const transformedFillPolygons = documentAxisFill
    ? (geometryElement.type === "rect" ? [outline] : flattenVectorPath(geometryElement as PathGeometryElement))
      .map((points) => transformDocumentPoints(element, points))
    : null;
  let sourcePaths: PointTuple[][];
  if (documentAxisFill) {
    if (transformedFillPolygons.length === 0) {
      sourcePaths = [];
    } else {
      const bounds = boundsOfPolygons(transformedFillPolygons);
      sourcePaths = fillVectorPaths({
        id: element.id,
        xMm: bounds.minXMm,
        yMm: bounds.minYMm,
        widthMm: bounds.maxXMm - bounds.minXMm,
        heightMm: bounds.maxYMm - bounds.minYMm
      }, layer.fillAlgorithm, layer.fillSpacingMm, transformedFillPolygons);
    }
  } else if (layer.operation === "fill") {
    if (["inset", "squares", "zigzag", "hilbert"].includes(layer.fillAlgorithm)) {
      sourcePaths = patternFillPaths(geometryElement, geometryElement.type === "rect" ? [outline] : flattenVectorPath(geometryElement as PathGeometryElement), layer.fillAlgorithm as PatternFillAlgorithm, layer.fillSpacingMm);
    } else if (geometryElement.type === "rect" && DIAGONAL_FILL_ANGLES[layer.fillAlgorithm]) {
      sourcePaths = fillVectorPaths(geometryElement, layer.fillAlgorithm, layer.fillSpacingMm, [outline]);
    } else if (geometryElement.type === "rect") {
      sourcePaths = fillPaths(geometryElement, layer.fillAlgorithm, layer.fillSpacingMm);
    } else {
      sourcePaths = fillVectorPaths(geometryElement, layer.fillAlgorithm, layer.fillSpacingMm);
    }
  } else if (geometryElement.type === "path") {
    sourcePaths = flattenVectorPath(geometryElement as PathGeometryElement);
  } else {
    sourcePaths = [outline];
  }
  // Rotation and skew happen in document space first, so the machine output matches the rendered object.
  const transformedPaths = documentAxisFill ? sourcePaths : sourcePaths.map((points) => transformDocumentPoints(element, points));
  const mappedPaths = transformedPaths.map((points) => mapPoints(document, points));
  const workPaths: DraftWorkPath[] = [];
  for (let pass = 1; pass <= layer.passes; pass += 1) {
    for (const points of mappedPaths) {
      workPaths.push({
        kind: "work",
        elementId: element.id,
        layerId: layer.id,
        operation: layer.operation,
        algorithm: layer.operation === "fill" ? layer.fillAlgorithm : "outline",
        pass,
        ...(element.powerPercent === undefined ? {} : { powerPercent: element.powerPercent }),
        points
      });
    }
  }
  return workPaths;
}

// A closed contour can begin at any vertex; begin at the one nearest the head so the job starts at the chosen origin.
function startClosedPathNear(points: PointMm[], head: PointMm): PointMm[] {
  const last = points.length - 1;
  if (last < 3 || distanceBetween(points[0], points[last]) > 1e-9) return points;
  let best = 0;
  for (let index = 1; index < last; index += 1) {
    if (distanceBetween(points[index], head) < distanceBetween(points[best], head) - 1e-9) best = index;
  }
  if (best === 0) return points;
  const loop = points.slice(0, last);
  return [...loop.slice(best), ...loop.slice(0, best), loop[best]];
}

// Orders are measured in machine coordinates, the same space as the head position.
// "center-out" radiates from the head when the job starts from the objects (the head sits under the chosen anchor)
// and from the document centre when it starts from the machine origin.
function orderLayerElements(document: DocumentModel, layer: Layer, elements: DocumentElement[], workByElement: Map<string, DraftWorkPath[]>, startPoint: PointMm | null, startsFromHead = false): DocumentElement[] {
  if (layer.objectOrder === "document") return elements;
  const head = startPoint ?? { xMm: 0, yMm: 0 };
  const workCenter = (element: DocumentElement): PointMm | null => {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const { points } of workByElement.get(element.id)) {
      for (const point of points) {
        minX = Math.min(minX, point.xMm);
        maxX = Math.max(maxX, point.xMm);
        minY = Math.min(minY, point.yMm);
        maxY = Math.max(maxY, point.yMm);
      }
    }
    return Number.isFinite(minX) ? { xMm: (minX + maxX) / 2, yMm: (minY + maxY) / 2 } : null;
  };
  if (layer.objectOrder === "center-out") {
    const { xMm, yMm } = mapMachinePoint(document, document.widthMm / 2, document.heightMm / 2);
    const reference = startsFromHead ? head : { xMm, yMm };
    const distances = new Map(elements.map((element) => {
      const center = workCenter(element);
      return [element.id, center ? distanceBetween(reference, center) : Infinity];
    }));
    return [...elements].sort((a, b) => distances.get(a.id) - distances.get(b.id));
  }
  if (elements.length > 2000) {
    throw new RangeError(`Layer ${layer.name} has too many objects for nearest-neighbor ordering; use document order or center-out`);
  }

  // A closed contour starts at the vertex nearest the head (see startClosedPathNear), so that vertex is its entry point.
  const entryDistance = (element: DocumentElement, from: PointMm): number => {
    const [first] = workByElement.get(element.id);
    const { points } = first;
    const closed = first.operation !== "fill" && points.length > 3 && distanceBetween(points[0], points.at(-1)) <= 1e-9;
    if (!closed) return distanceBetween(from, points[0]);
    let best = Infinity;
    for (let index = 0; index < points.length - 1; index += 1) best = Math.min(best, distanceBetween(from, points[index]));
    return best;
  };
  const remaining = elements.filter((element) => workByElement.get(element.id).length > 0);
  const ordered: DocumentElement[] = [];
  let current = head;
  while (remaining.length > 0) {
    let nearestIndex = 0;
    let nearestDistance = Infinity;
    for (let index = 0; index < remaining.length; index += 1) {
      const distance = entryDistance(remaining[index], current);
      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearestIndex = index;
      }
    }
    const [next] = remaining.splice(nearestIndex, 1);
    ordered.push(next);
    current = workByElement.get(next.id).at(-1).points.at(-1);
  }
  return ordered;
}

function paintPartKey(element: { pathData?: string; xMm: number; yMm: number; widthMm?: number; heightMm?: number }): string {
  return [element.pathData, element.xMm, element.yMm, element.widthMm, element.heightMm].join("|");
}

// A fill part and a stroke part imported from one SVG path share geometry; the layer operation
// decides which one is machined so the same contour is never burned twice.
function withoutShadowedPaintParts(layerElements: DocumentElement[], layer: Layer): DocumentElement[] {
  const isPart = (element: DocumentElement, fillMode: PathColorMode, strokeMode: PathColorMode): boolean => element.type === "path"
    && element.fillColorMode === fillMode && element.strokeColorMode === strokeMode;
  const keep = (element: DocumentElement): boolean => {
    const loser = layer.operation === "fill" ? isPart(element, "none", "layer") : isPart(element, "layer", "none");
    const winner: [PathColorMode, PathColorMode] = layer.operation === "fill" ? ["layer", "none"] : ["none", "layer"];
    return !loser || !layerElements.some((other) => other !== element && isPart(other, ...winner)
      && paintPartKey(other) === paintPartKey(element));
  };
  return layerElements.filter(keep);
}

export const START_FROM_MODES = Object.freeze(["absolute", "objects"] as const);
export type StartFromMode = typeof START_FROM_MODES[number];
export const START_ANCHORS: readonly OriginPoint[] = Object.freeze([...ORIGIN_POINTS]);

// "absolute" starts at the machine origin; "head" puts the chosen drawing anchor under the current laser position.
export function jobStartSettings(mode: "absolute" | "head" | "objects", anchor: OriginPoint = "top-left"): { startFrom: StartFromMode; startAnchor: OriginPoint } {
  // Unknown modes are rejected, never reinterpreted: silently treating any
  // non-"absolute" value as "objects" would move the job start without the
  // user asking. "head" (UI wording) and "objects" (planner wording) are
  // the two known spellings of starting from the current head position.
  if (mode === "absolute") return { startFrom: "absolute", startAnchor: "top-left" };
  if (mode !== "head" && mode !== "objects") {
    throw new CommBurnRangeError("grbl.invalidStartFrom", { startFrom: mode }, { message: `Unsupported start mode: ${mode}` });
  }
  if (!START_ANCHORS.includes(anchor)) {
    throw new CommBurnRangeError("grbl.invalidStartAnchor", { anchor }, { message: `Unsupported start anchor: ${anchor}` });
  }
  return { startFrom: "objects", startAnchor: anchor };
}
export const WORK_COORDINATE_SYSTEMS = Object.freeze(["G54", "G55", "G56", "G57", "G58", "G59"] as const);
export type WorkCoordinateSystem = typeof WORK_COORDINATE_SYSTEMS[number];
// "absolute" uses the chosen work zero; "objects" places the drawing anchor at the current head position.
function planGrblJobBase(input: DocumentInput, settings: GrblJobSettings, startReference: PointMm | null = null, absolute: GrblJobPlan = buildGrblJob(input, settings, { xMm: 0, yMm: 0 }, startReference)): GrblJobPlan {
  const startFrom = settings.startFrom ?? "absolute";
  if (!START_FROM_MODES.includes(startFrom)) {
    throw new CommBurnRangeError("grbl.invalidStartFrom", { startFrom }, { message: `Unsupported start mode: ${startFrom}` });
  }
  const anchor = settings.startAnchor ?? "top-left";
  if (!START_ANCHORS.includes(anchor)) {
    throw new CommBurnRangeError("grbl.invalidStartAnchor", { anchor }, { message: `Unsupported start anchor: ${anchor}` });
  }
  if (startFrom === "absolute") return absolute;
  const frame = machineFrame(createDocument(input));
  const stagePoints = absolute.paths.filter(({ kind }) => kind === "work")
    .flatMap((path) => path.points.map((point) => machineToStage(frame, point.xMm, point.yMm)));
  const xs = stagePoints.map((point) => point.xMm);
  const ys = stagePoints.map((point) => point.yMm);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const { horizontal, vertical } = pointAxes(anchor);
  const anchorStage = {
    xMm: horizontal === "center" ? (minX + maxX) / 2 : horizontal === "left" ? minX : maxX,
    yMm: vertical === "center" ? (minY + maxY) / 2 : vertical === "top" ? minY : maxY
  };
  const offset = stageToMachine(frame, anchorStage.xMm, anchorStage.yMm);
  return buildGrblJob(input, settings, offset, startReference);
}

export function planGrblJob(input: DocumentInput, settings: GrblJobSettings): GrblJobPlan {
  const document = createDocument(input);
  // The drawing bounds check uses document coordinates; it cannot establish the head's physical position.
  const absolute = buildGrblJob(input, settings, { xMm: 0, yMm: 0 });
  // Machine coordinates are compared with the bed through the origin frame, so centred axes can be negative.
  const frame = machineFrame(document);
  const outside = absolute.paths.some(({ points }) => points.some((point) => {
    const { xMm, yMm } = machineToStage(frame, point.xMm, point.yMm);
    return xMm < -1e-6 || yMm < -1e-6 || xMm > document.widthMm + 1e-6 || yMm > document.heightMm + 1e-6;
  }));
  if (outside) {
    throw new CommBurnRangeError("grbl.outsideMachineArea", {}, { message: "The job would move the head outside the machine bed" });
  }
  return planGrblJobBase(input, settings, null, absolute);
}

// Converts machine-space coordinates to stage millimetres for the machine preview.
export function planToDocumentSpace(input: DocumentInput, plan: GrblJobPlan): GrblJobPlan {
  const document = createDocument(input);
  const { xMm: offsetX, yMm: offsetY } = plan.stats.startOffsetMm ?? { xMm: 0, yMm: 0 };
  const toDocument = (point: PointMm): PointMm => unmapMachinePoint(document, point.xMm + offsetX, point.yMm + offsetY);
  return { ...plan, paths: plan.paths.map((path) => ({ ...path, points: path.points.map(toDocument) })) };
}

// Axis inversions change the G-code and preview only; the start marker stays where the job begins on the stage.
function unflippedStart(input: DocumentInput, settings: GrblJobSettings): PointMm | null {
  const plain = { ...input, origin: { corner: input.origin?.corner ?? "top-left", flipX: false, flipY: false } };
  const work = planToDocumentSpace(plain, planGrblJob(plain, settings)).paths.filter(({ kind }) => kind === "work");
  return work[0]?.points[0] ?? null;
}

// Where the job starts, ends and where machine X0 Y0 sits, in document (STAGE) millimetres,
// plus the document direction of +X and +Y, so the editor can draw the same reference the G-code uses.
export function jobReferencePoints(input: DocumentInput, settings: GrblJobSettings): {
  bounds: { minXMm: number; minYMm: number; maxXMm: number; maxYMm: number };
  origin: PointMm;
  start: PointMm;
  end: PointMm;
  xDirection: 1 | -1;
  yDirection: 1 | -1;
} | null {
  const plan = planGrblJob(input, settings);
  const work = planToDocumentSpace(input, plan).paths.filter(({ kind }) => kind === "work");
  if (work.length === 0) return null;
  const document = createDocument(input);
  const { flipX, flipY } = mapMachinePoint(document, 0, 0);
  const { xMm: offsetX, yMm: offsetY } = plan.stats.startOffsetMm;
  const corners = work.flatMap(({ points }) => points);
  const xs = corners.map(({ xMm }) => xMm);
  const ys = corners.map(({ yMm }) => yMm);
  return {
    bounds: { minXMm: Math.min(...xs), minYMm: Math.min(...ys), maxXMm: Math.max(...xs), maxYMm: Math.max(...ys) },
    origin: unmapMachinePoint(document, offsetX, offsetY),
    // Without mirrored axes the unflipped plan is the same plan, so it is not planned a second time.
    start: (flipX || flipY ? unflippedStart(input, settings) : null) ?? work[0].points[0],
    end: work.at(-1).points.at(-1),
    xDirection: flipX ? -1 : 1,
    yDirection: flipY ? -1 : 1
  };
}

function buildGrblJob(input: DocumentInput, settings: GrblJobSettings, offset: PointMm, startReference: PointMm | null = null): GrblJobPlan {
  const document = createDocument(input);
  const laserPowerMode = settings.laserPowerMode ?? "M4";
  if (!["M3", "M4"].includes(laserPowerMode)) {
    throw new CommBurnRangeError("grbl.invalidLaserPowerMode", { mode: String(laserPowerMode) }, { message: `Unsupported laser power mode: ${laserPowerMode}` });
  }
  const rasters = settings.rasters ?? {};
  const rasterMode = settings.imageMode ?? "grayscale";
  const isRaster = (element: DocumentElement): element is ImageElement => element.type === "image" && rasters[element.id] !== undefined;
  const shiftNumber = (value: number, by: number): number => by === 0 ? value : Number((value - by).toFixed(6));
  const shift = (point: PointMm): PointMm => offset.xMm === 0 && offset.yMm === 0
    ? point
    : { ...point, xMm: shiftNumber(point.xMm, offset.xMm), yMm: shiftNumber(point.yMm, offset.yMm) };
  const coordinateSystem = settings.workCoordinateSystem;
  if (coordinateSystem !== undefined && !WORK_COORDINATE_SYSTEMS.includes(coordinateSystem)) {
    throw new CommBurnRangeError("grbl.invalidWorkCoordinateSystem", { coordinateSystem }, { message: `Unsupported work coordinate system: ${coordinateSystem}` });
  }
  const feedOverride = settings.feedMmPerMinute === undefined
    ? null
    : positiveNumber(settings.feedMmPerMinute, "feedMmPerMinute");
  const maxSpindleSpeed = positiveNumber(settings.maxSpindleSpeed, "maxSpindleSpeed");
  const powerOverride = settings.powerPercent;
  if (powerOverride !== undefined && (typeof powerOverride !== "number" || !Number.isFinite(powerOverride) || powerOverride <= 0 || powerOverride > 100)) {
    throw new RangeError("powerPercent must be greater than zero and at most 100");
  }
  const activeLayers = document.layers.filter((layer) => layer.enabled);
  const activeLayerIds = new Set(activeLayers.map((layer) => layer.id));
  const elements = document.elements.filter((element) => activeLayerIds.has(element.layerId)
    && (element.type !== "text" || element.text.trim().length > 0));
  if (elements.length === 0) throw new CommBurnRangeError("grbl.noObjects", {}, { message: "The job has no objects in enabled layers" });
  if (elements.some((element) => !["rect", "path", "text"].includes(element.type) && !isRaster(element))) {
    throw new CommBurnRangeError("grbl.unsupportedGeometry", {}, { message: "GRBL supports rectangles, editable vector paths, and editable text in the built-in engraving fonts" });
  }

  const relative = settings.startFrom === "objects";
  const gcode = ["G21", relative ? "G91" : "G90", "G94", "M5"];
  if (coordinateSystem) gcode.splice(1, 0, coordinateSystem);
  const paths: GrblJobPath[] = [];
  let previousPoint: PointMm | null = null;
  let emittedPoint = { xMm: 0, yMm: 0 };
  const moveTo = (command: string, point: PointMm, suffix = ""): void => {
    const x = relative ? Number((point.xMm - emittedPoint.xMm).toFixed(6)) : point.xMm;
    const y = relative ? Number((point.yMm - emittedPoint.yMm).toFixed(6)) : point.yMm;
    emittedPoint = relative ? { xMm: emittedPoint.xMm + x, yMm: emittedPoint.yMm + y } : point;
    gcode.push(`${command} X${x} Y${y}${suffix}`);
  };
  let travelDistanceMm = 0;
  let workDistanceMm = 0;
  const estimatedWorkTimeSecondsByOperation: Record<LayerOperation, number> = { engrave: 0, cut: 0, fill: 0 };
  for (const layer of activeLayers) {
    const layerElements = withoutShadowedPaintParts(elements.filter((element) => element.layerId === layer.id), layer);
    if (layerElements.length === 0) continue;
    const feedMmPerMinute = feedOverride ?? layer.feedMmPerMinute;
    const powerPercent = powerOverride ?? layer.powerPercent;
    const power = Math.round(maxSpindleSpeed * powerPercent / 100);
    const workByElement = new Map(layerElements.map((element) => [
      element.id,
      isRaster(element)
        ? createImageWorkPaths(document, layer, element, rasters[element.id], rasterMode)
        : createElementWorkPaths(document, layer, element)
    ]));
    for (const element of layerElements) {
      const points = workByElement.get(element.id).flatMap(({ points: pathPoints }) => pathPoints);
      for (const point of points) {
        const documentPoint = unmapMachinePoint(document, point.xMm, point.yMm);
        if (documentPoint.xMm < 0 || documentPoint.xMm > document.widthMm
          || documentPoint.yMm < 0 || documentPoint.yMm > document.heightMm) {
          throw new CommBurnRangeError("grbl.outsideWorkArea", { id: element.id }, { message: `Element ${element.id} extends outside the document work area` });
        }
      }
    }
    if ([...workByElement.values()].every((workPaths) => workPaths.length === 0)) {
      throw new RangeError(`Layer ${layer.name} has no fillable paths at the selected spacing`);
    }
    const initialHead = startReference ?? { xMm: offset.xMm, yMm: offset.yMm };
    const orderedElements = orderLayerElements(document, layer, layerElements, workByElement, previousPoint ?? initialHead, relative);
    for (const element of orderedElements) {
      for (const sourceWorkPath of workByElement.get(element.id)) {
        const head = previousPoint ?? initialHead;
        const workPath = sourceWorkPath.operation === "fill"
          ? sourceWorkPath
          : { ...sourceWorkPath, points: startClosedPathNear(sourceWorkPath.points, head) };
        if (paths.length >= 100000) {
          throw new RangeError("O trabalho excede o limite seguro de 100.000 trajetórias GRBL; reduza objetos/passagens ou aumente o espaçamento do preenchimento.");
        }
        const start = workPath.points[0];
        const shiftedPath = { ...workPath, points: workPath.points.map(shift), feedMmPerMinute };
        if (previousPoint) {
          const travelMm = distanceBetween(previousPoint, start);
          if (travelMm > 0) {
            if (paths.length >= 100000) {
              throw new RangeError("O trabalho excede o limite seguro de 100.000 trajetórias GRBL; reduza objetos/passagens ou aumente o espaçamento do preenchimento.");
            }
            paths.push({
              kind: "travel",
              elementId: element.id,
              layerId: layer.id,
              points: [shift(previousPoint), shift(start)]
            });
            travelDistanceMm += travelMm;
          }
        }
        gcode.push("M5");
        moveTo("G0", shiftedPath.points[0]);
        const pathPower = workPath.powerPercent ?? powerPercent;
        gcode.push(`${laserPowerMode} S${Math.round(maxSpindleSpeed * pathPower / 100)}`);
        gcode.push(`G1 F${feedMmPerMinute}`);
        for (const [pointIndex, point] of shiftedPath.points.slice(1).entries()) {
          const fraction = workPath.segmentPowerFractions?.[pointIndex];
          let spindle = "";
          if (fraction !== undefined) spindle = ` S${Math.round(maxSpindleSpeed * powerPercent / 100 * fraction)}`;
          moveTo("G1", point, spindle);
        }
        paths.push(shiftedPath);
        let pathDistanceMm = 0;
        for (let index = 1; index < workPath.points.length; index += 1) {
          const distanceMm = distanceBetween(workPath.points[index - 1], workPath.points[index]);
          workDistanceMm += distanceMm;
          pathDistanceMm += distanceMm;
        }
        estimatedWorkTimeSecondsByOperation[workPath.operation] += pathDistanceMm / feedMmPerMinute * 60;
        previousPoint = workPath.points.at(-1);
        if (workPath.operation !== "fill") gcode.push("M5");
      }
    }
  }
  gcode.push("M5");
  // Return the head to where the job began (no homing); the laser is already off.
  if (previousPoint) {
    const home = shift(startReference ?? offset);
    const returnMm = distanceBetween(shift(previousPoint), home);
    if (returnMm > 0) {
      paths.push({ kind: "travel", elementId: null, layerId: null, points: [shift(previousPoint), home] });
      travelDistanceMm += returnMm;
      moveTo("G0", home);
    }
  }
  if (relative) gcode.push("G90");
  return {
    gcode: `${gcode.join("\n")}\n`,
    paths,
    stats: {
      workPathCount: paths.filter((path) => path.kind === "work").length,
      rapidMoveCount: paths.filter((path) => path.kind === "travel").length,
      workDistanceMm,
      travelDistanceMm,
      startOffsetMm: { xMm: offset.xMm, yMm: offset.yMm },
      estimatedWorkTimeSecondsByOperation
    }
  };
}

export function renderGrblJob(input: DocumentInput, settings: GrblJobSettings): string {
  return planGrblJob(input, settings).gcode;
}
