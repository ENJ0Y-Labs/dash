function isEditableElement(element) {
  if (!element || typeof element !== "object") return false;
  if (element.isContentEditable === true) return true;

  const tagName = typeof element.tagName === "string"
    ? element.tagName.toLowerCase()
    : "";
  if (tagName === "input" || tagName === "textarea" || tagName === "select") {
    return true;
  }

  return typeof element.closest === "function" &&
    Boolean(element.closest(
      "input, textarea, select, [contenteditable]:not([contenteditable='false'])"
    ));
}

const DRAG_THRESHOLD = 6;
const MAX_MOVEMENT_DELTA = 200;
let diagnosticDragSequence = 0;

function createCharacterInteractions({
  characterElement,
  keyboardTarget,
  documentRef,
  controller,
  desktopBridge = null,
  diagnosticsBridge = null
}) {
  if (!characterElement || typeof characterElement.addEventListener !== "function" ||
      typeof characterElement.removeEventListener !== "function") {
    throw new TypeError("A character element with event listener support is required");
  }
  if (!keyboardTarget || typeof keyboardTarget.addEventListener !== "function" ||
      typeof keyboardTarget.removeEventListener !== "function") {
    throw new TypeError("A keyboard target with event listener support is required");
  }
  if (!controller || typeof controller.getCurrentState !== "function" ||
      typeof controller.playOnce !== "function" ||
      typeof controller.requestState !== "function") {
    throw new TypeError("A compatible animation controller is required");
  }
  if (desktopBridge !== null && typeof desktopBridge.moveWindowBy !== "function") {
    throw new TypeError("The desktop bridge must provide moveWindowBy");
  }
  if (diagnosticsBridge !== null && typeof diagnosticsBridge.recordDragEvent !== "function") {
    throw new TypeError("The diagnostics bridge must provide recordDragEvent");
  }

  let destroyed = false;
  let pointerState = null;
  let suppressNextClick = false;

  function handleCharacterClick(event) {
    if (suppressNextClick) {
      suppressNextClick = false;
      event?.preventDefault?.();
      event?.stopPropagation?.();
      return;
    }
    if (destroyed || controller.getCurrentState() !== "sleep") return;
    controller.playOnce("yawn");
  }

  function recordDiagnostic(state, name, event, sentDeltaX = 0, sentDeltaY = 0) {
    if (!diagnosticsBridge) return;

    try {
      const container = documentRef?.querySelector?.("#app") || characterElement.parentElement;
      const toRect = (element) => {
        if (!element || typeof element.getBoundingClientRect !== "function") return null;
        const rect = element.getBoundingClientRect();
        return {
          x: rect.x,
          y: rect.y,
          width: rect.width,
          height: rect.height,
          top: rect.top,
          right: rect.right,
          bottom: rect.bottom,
          left: rect.left
        };
      };
      const computedStyle = typeof keyboardTarget.getComputedStyle === "function"
        ? keyboardTarget.getComputedStyle(characterElement)
        : null;

      diagnosticsBridge.recordDragEvent({
        dragId: state.dragId,
        event: name,
        renderer: {
          timestamp: keyboardTarget.performance?.now?.() ?? 0,
          viewport: {
            width: keyboardTarget.innerWidth,
            height: keyboardTarget.innerHeight
          },
          devicePixelRatio: keyboardTarget.devicePixelRatio,
          containerRect: toRect(container),
          imageRect: toRect(characterElement),
          naturalImage: {
            width: characterElement.naturalWidth,
            height: characterElement.naturalHeight
          },
          computedTransform: computedStyle?.transform ?? "unavailable"
        },
        pointer: {
          clientX: Number.isFinite(event?.clientX) ? event.clientX : 0,
          clientY: Number.isFinite(event?.clientY) ? event.clientY : 0,
          movementX: Number.isFinite(event?.movementX) ? event.movementX : 0,
          movementY: Number.isFinite(event?.movementY) ? event.movementY : 0,
          sentDeltaX,
          sentDeltaY
        }
      });
    } catch {
      // A diagnostic failure must never interrupt normal pointer handling.
    }
  }

  function handlePointerDown(event) {
    if (destroyed || pointerState || event.button !== 0 || event.isPrimary === false) return;
    if (!Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) return;

    suppressNextClick = false;
    const pointerId = Number.isFinite(event.pointerId) ? event.pointerId : 1;
    pointerState = {
      pointerId,
      dragId: diagnosticsBridge
        ? "drag-" + Date.now() + "-" + (++diagnosticDragSequence)
        : null,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      dragging: false
    };

    recordDiagnostic(pointerState, "pointerdown", event);

    try {
      characterElement.setPointerCapture?.(pointerId);
    } catch {
      // Pointer capture can fail if the pointer is no longer active.
      pointerState = null;
    }
  }

  function sendMovement(deltaX, deltaY) {
    if (!desktopBridge || (deltaX === 0 && deltaY === 0)) return;
    const safeX = Math.max(-MAX_MOVEMENT_DELTA, Math.min(MAX_MOVEMENT_DELTA, deltaX));
    const safeY = Math.max(-MAX_MOVEMENT_DELTA, Math.min(MAX_MOVEMENT_DELTA, deltaY));
    desktopBridge.moveWindowBy(safeX, safeY);
  }

  function handlePointerMove(event) {
    if (!pointerState || event.pointerId !== pointerState.pointerId) return;
    if (!Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) return;

    const state = pointerState;
    if (!state.dragging) {
      const distance = Math.hypot(
        event.clientX - state.startX,
        event.clientY - state.startY
      );
      if (distance < DRAG_THRESHOLD) return;
      state.dragging = true;
      characterElement.classList?.add("is-dragging");
      recordDiagnostic(state, "drag-start", event);
    }

    event.preventDefault?.();
    const deltaX = event.clientX - state.lastX;
    const deltaY = event.clientY - state.lastY;
    const sentDeltaX = Math.max(-MAX_MOVEMENT_DELTA, Math.min(MAX_MOVEMENT_DELTA, deltaX));
    const sentDeltaY = Math.max(-MAX_MOVEMENT_DELTA, Math.min(MAX_MOVEMENT_DELTA, deltaY));
    recordDiagnostic(state, "before-move", event, sentDeltaX, sentDeltaY);
    sendMovement(sentDeltaX, sentDeltaY);
    state.lastX = event.clientX;
    state.lastY = event.clientY;
    recordDiagnostic(state, "after-move", event, sentDeltaX, sentDeltaY);
  }

  function finishPointer(event) {
    if (!pointerState || event.pointerId !== pointerState.pointerId) return;
    const state = pointerState;
    recordDiagnostic(state, event.type, event);
    if (state.dragging) suppressNextClick = true;
    pointerState = null;
    characterElement.classList?.remove("is-dragging");
  }

  function handleKeydown(event) {
    if (destroyed || event.repeat || event.isComposing) return;

    const target = event.target;
    const activeElement = documentRef?.activeElement;
    if (isEditableElement(target) || isEditableElement(activeElement)) return;

    switch (typeof event.key === "string" ? event.key.toLowerCase() : "") {
      case "y":
        controller.playOnce("yawn");
        break;
      case "s":
        controller.playOnce("stretch");
        break;
      case "z":
        if (controller.getCurrentState() !== "sleep") {
          controller.requestState("sleep");
        }
        break;
      default:
        break;
    }
  }

  characterElement.addEventListener("click", handleCharacterClick);
  characterElement.addEventListener("pointerdown", handlePointerDown);
  characterElement.addEventListener("pointermove", handlePointerMove);
  characterElement.addEventListener("pointerup", finishPointer);
  characterElement.addEventListener("pointercancel", finishPointer);
  characterElement.addEventListener("lostpointercapture", finishPointer);
  keyboardTarget.addEventListener("keydown", handleKeydown);

  return Object.freeze({
    destroy() {
      if (destroyed) return;
      destroyed = true;
      pointerState = null;
      characterElement.classList?.remove("is-dragging");
      characterElement.removeEventListener("click", handleCharacterClick);
      characterElement.removeEventListener("pointerdown", handlePointerDown);
      characterElement.removeEventListener("pointermove", handlePointerMove);
      characterElement.removeEventListener("pointerup", finishPointer);
      characterElement.removeEventListener("pointercancel", finishPointer);
      characterElement.removeEventListener("lostpointercapture", finishPointer);
      keyboardTarget.removeEventListener("keydown", handleKeydown);
    }
  });
}

export { createCharacterInteractions };
