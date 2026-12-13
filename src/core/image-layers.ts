// Raster images never share a layer with vector objects, so these helpers keep images in their own layers.

// The element fields these helpers read; callers keep their full element type.
type LayeredElement = {
  id: string;
  layerId: string;
  type: string;
};

export type ElementKind = "raster" | "vector";

const kindOf = (element: LayeredElement): ElementKind => element.type === "image" ? "raster" : "vector";

// True when every element in `layerId`, plus `movedIds` once moved there, is the same kind.
export function canMoveElementsToLayer(elements: readonly LayeredElement[], movedIds: ReadonlySet<string>, layerId: string): boolean {
  const kinds = new Set(elements.filter((element) => element.layerId === layerId && !movedIds.has(element.id)).map(kindOf));
  elements.filter((element) => movedIds.has(element.id)).forEach((element) => kinds.add(kindOf(element)));
  return kinds.size <= 1;
}

export function layerAcceptsKind(elements: readonly LayeredElement[], layerId: string, kind: ElementKind): boolean {
  return elements.every((element) => element.layerId !== layerId || kindOf(element) === kind);
}

// Layers that can receive vectors converted from `sourceId`: unlocked and free of other raster images.
export function vectorTargetLayers<L extends { id: string; locked: boolean }>(layers: readonly L[], elements: readonly LayeredElement[], sourceId: string): L[] {
  return layers.filter((layer) => !layer.locked && !elements.some((element) =>
    element.layerId === layer.id && element.type === "image" && element.id !== sourceId));
}

export function moveImagesToLayer<E extends LayeredElement>(elements: readonly E[], layerId: string): E[] {
  return elements.map((element) => element.type === "image" ? { ...element, layerId } : element);
}
