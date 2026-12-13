// Numeric element properties the inspector can adjust in bulk: positions and
// sizes in mm, rotation in degrees.
export type AdjustableProperty = "xMm" | "yMm" | "widthMm" | "heightMm" | "rotationDeg";

type AdjustablePropertyRule = {
  minimum: number;
  // Element types whose size must stay positive instead of reaching the minimum.
  positiveTypes?: readonly string[];
};

export const ADJUSTABLE_PROPERTIES: Readonly<Record<AdjustableProperty, AdjustablePropertyRule>> = Object.freeze({
  xMm: { minimum: -Infinity },
  yMm: { minimum: -Infinity },
  widthMm: { minimum: 0, positiveTypes: ["rect", "ellipse"] },
  heightMm: { minimum: 0, positiveTypes: ["rect", "ellipse"] },
  rotationDeg: { minimum: -Infinity }
});

// The element fields bulk adjustment reads; not every element carries every property.
export type AdjustableElement = {
  id: string;
  type: string;
} & Partial<Record<AdjustableProperty, number>>;

export type PropertyAdjustment = {
  property: AdjustableProperty;
  mode: "set" | "relative";
  value: number;
};

export type PropertyUpdate = {
  id: string;
  patch: Partial<Record<AdjustableProperty, number>>;
};

function minimumFor(element: AdjustableElement, property: AdjustableProperty): number {
  const { minimum, positiveTypes = [] } = ADJUSTABLE_PROPERTIES[property];
  return positiveTypes.includes(element.type) ? 0.1 : minimum;
}

// mode "set" links every selected element to the same value;
// mode "relative" adds the delta to each element's own value.
// Property and mode are validated at runtime because callers feed them from the DOM.
export function computeAdjustedUpdates(elements: readonly AdjustableElement[], selectedIds: Iterable<string>, { property, mode, value }: PropertyAdjustment): PropertyUpdate[] {
  if (!ADJUSTABLE_PROPERTIES[property]) throw new RangeError(`Propriedade não ajustável: ${property}`);
  if (!Number.isFinite(value)) throw new RangeError("Valor inválido para ajuste de propriedade.");
  if (mode !== "set" && mode !== "relative") throw new RangeError(`Modo de ajuste desconhecido: ${mode}`);

  const updates: PropertyUpdate[] = [];
  for (const id of selectedIds) {
    const element = elements.find((candidate) => candidate.id === id);
    if (!element) continue;
    const current = element[property];
    if (mode === "relative" && !Number.isFinite(current)) continue;
    const next = mode === "set" ? value : (current as number) + value;
    const bounded = Math.max(minimumFor(element, property), next);
    updates.push({ id, patch: { [property]: bounded } });
  }
  return updates;
}
