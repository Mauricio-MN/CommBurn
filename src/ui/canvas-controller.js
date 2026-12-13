import { resizeBounds, scaleElementPatch } from "./size-handles.js";

function toCanvasPoint(svg, event) {
  const screenPoint = svg.createSVGPoint();
  screenPoint.x = event.clientX;
  screenPoint.y = event.clientY;
  return screenPoint.matrixTransform(svg.getScreenCTM().inverse());
}

function getCenter(element) {
  if (element.type === "text") return { xMm: element.xMm, yMm: element.yMm };
  return { xMm: element.xMm + element.widthMm / 2, yMm: element.yMm + element.heightMm / 2 };
}

export function getSelectionBounds(elements) {
  const bounds = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  for (const element of elements) {
    const widthMm = element.widthMm ?? element.fontSizeMm;
    const heightMm = element.heightMm ?? element.fontSizeMm;
    const top = element.yMm - (element.type === "text" ? element.fontSizeMm : 0);
    bounds.left = Math.min(bounds.left, element.xMm);
    bounds.top = Math.min(bounds.top, top);
    bounds.right = Math.max(bounds.right, element.xMm + widthMm);
    bounds.bottom = Math.max(bounds.bottom, top + heightMm);
  }
  return bounds;
}

function angleBetween(center, point) {
  return Math.atan2(point.y - center.yMm, point.x - center.xMm) * 180 / Math.PI;
}

function multiplyMatrices(left, right) {
  return {
    a: left.a * right.a + left.c * right.b,
    b: left.b * right.a + left.d * right.b,
    c: left.a * right.c + left.c * right.d,
    d: left.b * right.c + left.d * right.d,
    e: left.a * right.e + left.c * right.f + left.e,
    f: left.b * right.e + left.d * right.f + left.f
  };
}

function objectTransform(element) {
  const center = getCenter(element);
  const radians = (element.rotationDeg ?? 0) * Math.PI / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const skewX = Math.tan((element.skewXDeg ?? 0) * Math.PI / 180);
  const skewY = Math.tan((element.skewYDeg ?? 0) * Math.PI / 180);
  const linear = {
    a: cos * (1 + skewX * skewY) - sin * skewY,
    b: sin * (1 + skewX * skewY) + cos * skewY,
    c: cos * skewX - sin,
    d: sin * skewX + cos
  };
  return {
    ...linear,
    e: center.xMm - linear.a * center.xMm - linear.c * center.yMm,
    f: center.yMm - linear.b * center.xMm - linear.d * center.yMm
  };
}

function inverseMatrix(matrix) {
  const determinant = matrix.a * matrix.d - matrix.b * matrix.c;
  return {
    a: matrix.d / determinant,
    b: -matrix.b / determinant,
    c: -matrix.c / determinant,
    d: matrix.a / determinant,
    e: (matrix.c * matrix.f - matrix.d * matrix.e) / determinant,
    f: (matrix.b * matrix.e - matrix.a * matrix.f) / determinant
  };
}

function transformPoint(point, matrix) {
  return {
    x: matrix.a * point.x + matrix.c * point.y + matrix.e,
    y: matrix.b * point.x + matrix.d * point.y + matrix.f
  };
}

function resizePreviewMatrix(element, startBounds, bounds, sx, sy) {
  const patch = scaleElementPatch(element, startBounds, bounds, sx, sy);
  const localResize = element.type === "text"
    ? {
        a: patch.fontSizeMm / element.fontSizeMm,
        b: 0,
        c: 0,
        d: patch.fontSizeMm / element.fontSizeMm,
        e: patch.xMm - patch.fontSizeMm / element.fontSizeMm * element.xMm,
        f: patch.yMm - patch.fontSizeMm / element.fontSizeMm * element.yMm
      }
    : {
        a: sx,
        b: 0,
        c: 0,
        d: sy,
        e: bounds.left - sx * startBounds.left,
        f: bounds.top - sy * startBounds.top
      };
  return multiplyMatrices(
    multiplyMatrices(objectTransform({ ...element, ...patch }), localResize),
    inverseMatrix(objectTransform(element))
  );
}

// Patch that scales one object about the selection centre; text scales its font size instead of its box.
export function scaleElementAboutCenter(element, center, scale) {
  const patch = {
    xMm: center.xMm + (element.xMm - center.xMm) * scale,
    yMm: center.yMm + (element.yMm - center.yMm) * scale
  };
  if (element.type === "text") {
    patch.fontSizeMm = element.fontSizeMm * scale;
  } else {
    patch.widthMm = element.widthMm * scale;
    patch.heightMm = element.heightMm * scale;
  }
  return patch;
}

function scaleBoundsAboutCenter(bounds, center, scale) {
  return {
    left: center.xMm + (bounds.left - center.xMm) * scale,
    top: center.yMm + (bounds.top - center.yMm) * scale,
    right: center.xMm + (bounds.right - center.xMm) * scale,
    bottom: center.yMm + (bounds.bottom - center.yMm) * scale
  };
}

function clampWarp(angle) {
  return Math.max(-79, Math.min(79, angle));
}

export class CanvasController {
  constructor(svg, callbacks) {
    this.svg = svg;
    this.callbacks = callbacks;
    this.interaction = null;
    this.marquee = svg.querySelector("#selection-marquee");
    svg.addEventListener("pointerdown", (event) => this.onPointerDown(event));
    svg.addEventListener("pointermove", (event) => this.onPointerMove(event));
    svg.addEventListener("pointerup", (event) => this.onPointerUp(event));
    svg.addEventListener("pointercancel", (event) => this.onPointerUp(event, true));
    svg.addEventListener("contextmenu", (event) => this.onContextMenu(event));
  }

  cancelInteraction() {
    if (this.interaction) this.onPointerUp({ pointerId: this.interaction.pointerId }, true);
  }

  onContextMenu(event) {
    const node = event.target.closest("[data-id]");
    if (!node) return;
    event.preventDefault();
    this.callbacks.contextMenu?.({ id: node.dataset.id, clientX: event.clientX, clientY: event.clientY });
  }

  beginHandleResize(event, handle, tool = "size") {
    this.callbacks.prepareElementTransform?.();
    const document = this.callbacks.getDocument();
    const selectedIds = new Set(this.callbacks.getSelectedIds());
    const selected = document.elements.filter((candidate) => selectedIds.has(candidate.id));
    if (selected.length === 0) return;
    if (selected.some((candidate) => document.layers.find((layer) => layer.id === candidate.layerId)?.locked)) {
      this.callbacks.notify("Desbloqueie todas as camadas selecionadas antes de transformar os objetos.");
      return;
    }
    this.interaction = {
      type: "resize",
      pointerId: event.pointerId,
      tool,
      handle,
      selected,
      startBounds: getSelectionBounds(selected)
    };
    this.svg.setPointerCapture(event.pointerId);
    event.preventDefault();
  }

  onPointerDown(event) {
    if (event.button !== 0) return;
    const tool = this.callbacks.getTool();
    if (event.target.closest("[data-rotate-handle]") && tool === "transform") {
      this.callbacks.prepareElementTransform?.();
      const document = this.callbacks.getDocument();
      const selectedIds = new Set(this.callbacks.getSelectedIds());
      const selected = document.elements.filter((candidate) => selectedIds.has(candidate.id));
      if (selected.length !== 1) return;
      const element = selected[0];
      if (document.layers.find((layer) => layer.id === element.layerId)?.locked) {
        this.callbacks.notify("Desbloqueie todas as camadas selecionadas antes de transformar os objetos.");
        return;
      }
      const center = getCenter(element);
      const startPoint = toCanvasPoint(this.svg, event);
      this.interaction = {
        type: "transform",
        pointerId: event.pointerId,
        id: element.id,
        selected,
        tool: "rotate",
        center,
        startPoint,
        startAngle: angleBetween(center, startPoint),
        startRotation: element.rotationDeg ?? 0
      };
      this.svg.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }
    const handle = event.target.closest("[data-size-handle]")?.dataset?.sizeHandle;
    if (handle && ["size", "transform"].includes(tool)) {
      this.beginHandleResize(event, handle, tool);
      return;
    }
    const node = event.target.closest("[data-id]");
    if (!node) {
      if (["select", "edit"].includes(tool)) {
        this.interaction = {
          type: "marquee",
          pointerId: event.pointerId,
          startPoint: toCanvasPoint(this.svg, event),
          startClientX: event.clientX,
          startClientY: event.clientY,
          additive: event.shiftKey,
          moved: false
        };
        this.svg.setPointerCapture(event.pointerId);
        event.preventDefault();
      } else {
        this.callbacks.deselect();
      }
      return;
    }
    const id = node.dataset.id;
    const document = this.callbacks.getDocument();
    const element = document.elements.find((candidate) => candidate.id === id);
    if (!element) return;
    const currentIds = this.callbacks.getSelectedIds();
    this.callbacks.select(id, {
      additive: event.shiftKey,
      toggle: event.shiftKey,
      keepExisting: currentIds.includes(id) && !event.shiftKey
    });
    if (tool === "edit") this.callbacks.revealInspector?.();
    if (["select", "edit"].includes(tool)) return;
    const selectedIds = this.callbacks.getSelectedIds();
    if (!selectedIds.includes(id)) return;
    const selectedSet = new Set(selectedIds);
    const selected = document.elements.filter((candidate) => selectedSet.has(candidate.id));
    if (!["move", "size", "transform"].includes(tool) && selected.length > 1) {
      this.callbacks.notify("Rotação e distorção de vários objetos ainda não estão disponíveis.");
      return;
    }
    if (selected.some((candidate) => document.layers.find((layer) => layer.id === candidate.layerId)?.locked)) {
      this.callbacks.notify("Desbloqueie todas as camadas selecionadas antes de transformar os objetos.");
      return;
    }

    const point = toCanvasPoint(this.svg, event);
    const bounds = getSelectionBounds(selected);
    const center = tool === "size"
      ? { xMm: (bounds.left + bounds.right) / 2, yMm: (bounds.top + bounds.bottom) / 2 }
      : getCenter(element);
    const startDistance = Math.hypot(point.x - center.xMm, point.y - center.yMm);
      const startBounds = bounds;
    this.interaction = {
      type: "transform",
      pointerId: event.pointerId,
      id,
      selected,
      tool,
      startBounds,
      startPoint: point,
      center,
      startDistance,
      scaleReference: Math.max(bounds.right - bounds.left, bounds.bottom - bounds.top, 0.1),
      startX: element.xMm,
      startY: element.yMm,
      startRotation: element.rotationDeg,
      startSkewX: element.skewXDeg,
      startSkewY: element.skewYDeg,
      startAngle: angleBetween(center, point),
      scaleMm: Math.max(element.widthMm ?? element.fontSizeMm, element.heightMm ?? element.fontSizeMm, 1)
    };
    this.svg.setPointerCapture(event.pointerId);
    event.preventDefault();
  }

  onPointerMove(event) {
    const action = this.interaction;
    if (!action || event.pointerId !== action.pointerId) return;
    if (action.type === "marquee") {
      this.updateMarquee(action, event);
      event.preventDefault();
      return;
    }
    // Each move re-renders the whole drawing, so only the latest pointer position is applied once per frame.
    action.latestEvent = event;
    if (action.frame == null) action.frame = requestAnimationFrame(() => this.flushPendingMove(action));
  }

  updateMarquee(action, event) {
    const point = toCanvasPoint(this.svg, event);
    const deltaX = point.x - action.startPoint.x;
    const deltaY = point.y - action.startPoint.y;
    const clientDeltaX = event.clientX - action.startClientX;
    const clientDeltaY = event.clientY - action.startClientY;
    action.moved = Math.abs(clientDeltaX) > 4 && Math.abs(clientDeltaY) > 4;
    if (action.moved) {
      this.marquee.setAttribute("x", Math.min(action.startPoint.x, point.x));
      this.marquee.setAttribute("y", Math.min(action.startPoint.y, point.y));
      this.marquee.setAttribute("width", Math.abs(deltaX));
      this.marquee.setAttribute("height", Math.abs(deltaY));
      this.marquee.setAttribute("visibility", "visible");
    }
  }

  flushPendingMove(action) {
    if (action.frame != null) cancelAnimationFrame(action.frame);
    action.frame = null;
    const event = action.latestEvent;
    action.latestEvent = null;
    if (!event) return;
    this.applyPointerMove(action, event);
  }

  applyPointerMove(action, event) {
    const point = toCanvasPoint(this.svg, event);
    if (action.type === "resize") {
      // Corners keep the proportions unless Shift is held; edges always stretch one axis.
      const element = action.selected.length === 1 ? action.selected[0] : null;
      const localPoint = element ? transformPoint(point, inverseMatrix(objectTransform(element))) : point;
      const { bounds, sx, sy } = resizeBounds(action.startBounds, action.handle, localPoint, { proportional: !event.shiftKey });
      action.resize = { bounds, sx, sy };
      const matrix = element
        ? resizePreviewMatrix(element, action.startBounds, bounds, sx, sy)
        : { a: sx, b: 0, c: 0, d: sy, e: bounds.left - sx * action.startBounds.left, f: bounds.top - sy * action.startBounds.top };
      const resizedElement = element ? { ...element, ...scaleElementPatch(element, action.startBounds, bounds, sx, sy) } : null;
      const frameTransform = resizedElement ? {
        rotationDeg: resizedElement.rotationDeg ?? 0,
        centerX: getCenter(resizedElement).xMm,
        centerY: getCenter(resizedElement).yMm
      } : null;
      this.callbacks.previewMatrix?.(action.selected.map((element) => element.id), matrix, bounds, frameTransform);
      return;
    }
    const deltaX = point.x - action.startPoint.x;
    const deltaY = point.y - action.startPoint.y;

    if (action.tool === "move" || action.tool === "transform") {
      // Dragging only shifts the drawn objects; the document is updated once on release.
      const snapped = this.callbacks.snapMoveDelta?.(action.selected.map((element) => element.id), action.startBounds, { x: deltaX, y: deltaY }) ?? { x: deltaX, y: deltaY };
      action.delta = snapped;
      this.callbacks.previewMove(action.selected.map((element) => element.id), snapped.x, snapped.y);
      this.callbacks.previewHandlesTransform?.({
        dxMm: snapped.x,
        dyMm: snapped.y,
        rotationDeg: action.selected.length === 1 ? action.selected[0].rotationDeg ?? 0 : 0
      });
    } else if (action.tool === "size") {
      // The drag only transforms the selected nodes; the document is rebuilt once on release.
      const currentDistance = Math.hypot(point.x - action.center.xMm, point.y - action.center.yMm);
      const scale = Math.max(0.01, 1 + (currentDistance - action.startDistance) / action.scaleReference);
      action.scale = scale;
      const matrix = { a: scale, d: scale, e: action.center.xMm * (1 - scale), f: action.center.yMm * (1 - scale) };
      this.callbacks.previewMatrix?.(action.selected.map((element) => element.id), matrix, scaleBoundsAboutCenter(action.startBounds, action.center, scale));
    } else if (action.tool === "rotate") {
      const angleDelta = angleBetween(action.center, point) - action.startAngle;
      const normalizedDelta = ((angleDelta + 180) % 360 + 360) % 360 - 180;
      action.patch = { rotationDeg: action.startRotation + normalizedDelta };
      this.callbacks.previewElement?.(action.id, action.patch);
      this.callbacks.previewHandlesTransform?.({
        rotationDeg: action.patch.rotationDeg,
        centerX: action.center.xMm,
        centerY: action.center.yMm
      });
    } else if (action.tool === "warp") {
      action.patch = {
        skewXDeg: clampWarp(action.startSkewX + deltaX / action.scaleMm * 30),
        skewYDeg: clampWarp(action.startSkewY + deltaY / action.scaleMm * 30)
      };
      this.callbacks.previewElement?.(action.id, action.patch);
    }
  }

  onPointerUp(event, cancelled = false) {
    if (!this.interaction || event.pointerId !== this.interaction.pointerId) return;
    const action = this.interaction;
    if (action.type !== "marquee") {
      if (cancelled && action.frame != null) cancelAnimationFrame(action.frame);
      else if (!cancelled) this.flushPendingMove(action);
    }
    this.interaction = null;
    if (action.type === "marquee") {
      this.marquee.setAttribute("visibility", "hidden");
      if (cancelled) return;
      if (action.moved) {
        const bounds = this.marquee.getBoundingClientRect();
        const ids = Array.from(this.svg.querySelectorAll("[data-id]"))
          .filter((node) => {
            const box = node.getBoundingClientRect();
            return box.left < bounds.right && box.right > bounds.left
              && box.top < bounds.bottom && box.bottom > bounds.top;
          })
          .map((node) => node.dataset.id);
        this.callbacks.selectMany(ids, { additive: action.additive });
      } else if (!action.additive) {
        this.callbacks.deselect();
      }
      return;
    }
    if (action.type === "resize") {
      this.callbacks.clearMovePreview({ cancelled });
      if (cancelled) return;
      if (action.resize) {
        const { bounds, sx, sy } = action.resize;
        this.callbacks.updateMany(action.selected.map((element) => ({
          id: element.id,
          patch: scaleElementPatch(element, action.startBounds, bounds, sx, sy)
        })), false);
      }
    } else if (action.tool === "move" || action.tool === "transform") {
      this.callbacks.clearMovePreview({ cancelled });
      if (cancelled) return;
      if (action.delta) {
        const { x, y } = action.delta;
        this.callbacks.updateMany(action.selected.map((element) => ({
          id: element.id,
          patch: { xMm: element.xMm + x, yMm: element.yMm + y }
        })), false);
      }
    } else if (action.tool === "rotate" || action.tool === "warp") {
      this.callbacks.clearMovePreview({ cancelled });
      if (cancelled) return;
      if (action.patch) this.callbacks.update(action.id, action.patch);
    } else if (action.tool === "size") {
      this.callbacks.clearMovePreview({ cancelled });
      if (cancelled) return;
      if (action.scale != null) {
        this.callbacks.updateMany(action.selected.map((element) => ({
          id: element.id,
          patch: scaleElementAboutCenter(element, action.center, action.scale)
        })), false);
      }
    }
    this.callbacks.commit();
  }
}
