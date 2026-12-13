// Two-finger drags and the move-view toggle scroll the stage instead of editing objects.
export function attachStagePan(stage, canvas, toggle) {
  const touches = new Map();
  let drag = null;
  let panMode = false;

  const midpoint = () => {
    const [first, second] = touches.values();
    return { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 };
  };
  const scrollStage = (x, y) => {
    stage.scrollLeft -= x - drag.x;
    stage.scrollTop -= y - drag.y;
    drag.x = x;
    drag.y = y;
  };

  toggle.addEventListener("click", () => {
    panMode = !panMode;
    toggle.setAttribute("aria-pressed", String(panMode));
  });

  stage.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "touch") touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (touches.size >= 2) {
      canvas.cancelInteraction();
      const { x, y } = midpoint();
      drag = { mode: "two-finger", x, y };
    } else if (panMode && event.button === 0) {
      drag = { mode: "one-pointer", pointerId: event.pointerId, x: event.clientX, y: event.clientY };
    } else {
      return;
    }
    event.stopPropagation();
    event.preventDefault();
    stage.setPointerCapture(event.pointerId);
  }, { capture: true });

  stage.addEventListener("pointermove", (event) => {
    if (touches.has(event.pointerId)) touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (!drag) return;
    if (drag.mode === "one-pointer") {
      if (event.pointerId !== drag.pointerId) return;
      event.stopPropagation();
      scrollStage(event.clientX, event.clientY);
      return;
    }
    event.stopPropagation();
    const { x, y } = midpoint();
    scrollStage(x, y);
  }, { capture: true });

  const endPointer = (event) => {
    touches.delete(event.pointerId);
    if (!drag) return;
    if (drag.mode === "one-pointer" && event.pointerId !== drag.pointerId) return;
    event.stopPropagation();
    if (drag.mode === "one-pointer" || touches.size < 2) drag = null;
  };
  stage.addEventListener("pointerup", endPointer, { capture: true });
  stage.addEventListener("pointercancel", endPointer, { capture: true });
}
