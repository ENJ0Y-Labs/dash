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

// Phase 3.1 ordinary dragging keeps its original six CSS-pixel Euclidean threshold.
const DRAG_THRESHOLD = 6;

// Phase 3.2 thresholds are CSS pixels, not physical display pixels. See
// docs/phase-3.2-character-petting.md for rationale and boundary-case tests.
const PETTING_AXIS_LOCK_THRESHOLD = 6;
const PETTING_MIN_OUTWARD_TRAVEL = 18;
const PETTING_MIN_REVERSAL_TRAVEL = 12;
const PETTING_MIN_PATH_LENGTH = 36;

let diagnosticDragSequence = 0;

function createCharacterInteractions({
  characterElement,
  keyboardTarget,
  documentRef,
  controller,
  desktopBridge = null,
  diagnosticsBridge = null,
  roamingController = null,
  onSuccessfulPetting = null,
  getTimestamp = null,
  onManualActivity = null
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
  if (desktopBridge !== null &&
      ["beginWindowDrag", "moveWindowDrag", "endWindowDrag"].some(
        (method) => typeof desktopBridge[method] !== "function"
      )) {
    throw new TypeError("The desktop bridge must provide the window drag lifecycle methods");
  }
  if (onManualActivity !== null && typeof onManualActivity !== "function") throw new TypeError("onManualActivity must be a function when provided");
  if (onSuccessfulPetting !== null && typeof onSuccessfulPetting !== "function") {
    throw new TypeError("onSuccessfulPetting must be a function when provided");
  }
  if (getTimestamp !== null && typeof getTimestamp !== "function") {
    throw new TypeError("getTimestamp must be a function when provided");
  }
  if ((onSuccessfulPetting === null) !== (getTimestamp === null)) {
    throw new TypeError("Petting event callback and timestamp provider must be supplied together");
  }
  if (diagnosticsBridge !== null && typeof diagnosticsBridge.recordDragEvent !== "function") {
    throw new TypeError("The diagnostics bridge must provide recordDragEvent");
  }

  let destroyed = false;
  let pointerState = null;
  let suppressNextClick = false;
  let pettingEventSequence = 0;
  const animationPauseReasons = new Set();

  function pauseWalkingAnimation(reason) {
    if (controller.getCurrentState() !== "walk" || animationPauseReasons.has(reason)) return;
    animationPauseReasons.add(reason);
    if (animationPauseReasons.size === 1) controller.pause();
  }

  function resumeWalkingAnimation(reason) {
    if (!animationPauseReasons.delete(reason)) return;
    if (animationPauseReasons.size === 0 && controller.getCurrentState() === "walk") controller.resume();
  }

  function handlePointerEnter() {
    if (controller.getCurrentState() !== "walk" || pointerState?.state === "dragging") return;
    pauseWalkingAnimation("hover");
    roamingController?.pause("hover");
  }

  function handlePointerLeave() {
    resumeWalkingAnimation("hover");
    roamingController?.resume("hover");
  }

  function handleCharacterClick(event) {
    // Shift-click is reserved for petting, including a stroke too short to qualify.
    if (event?.shiftKey === true) {
      suppressNextClick = false;
      event.preventDefault?.();
      event.stopPropagation?.();
      return;
    }
    if (suppressNextClick) {
      suppressNextClick = false;
      event?.preventDefault?.();
      event?.stopPropagation?.();
      return;
    }
    if (destroyed) return;
    notifyManualActivity("character-click");
    const state = controller.getCurrentState();
    if (state === "sleep") controller.playOnce("yawn");
    else if (state === "idle") {
      controller.requestState("walk");
    } else if (state === "walk") controller.requestState("idle");
  }

  function recordDiagnostic(state, name, event, moveRequestSent = false) {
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
          sentDeltaX: 0,
          sentDeltaY: 0,
          sentMoveRequest: moveRequestSent
        }
      });
    } catch {
      // A diagnostic failure must never interrupt normal pointer handling.
    }
  }

  function notifyManualActivity(reason) {
    try { onManualActivity?.(reason); } catch { /* A behaviour callback must not break input handling. */ }
  }

  function showPettingResponse() {
    characterElement.classList?.remove("is-petted");
    void characterElement.offsetWidth;
    characterElement.classList?.add("is-petted");
  }

  function handlePettingMove(state, event) {
    if (state.phase === "cancelled" || state.phase === "completed") return;
    if (event.shiftKey !== true) {
      state.phase = "cancelled";
      return;
    }

    const deltaX = event.clientX - state.lastX;
    const deltaY = event.clientY - state.lastY;
    state.pathLength += Math.hypot(deltaX, deltaY);

    const fromStartX = event.clientX - state.startX;
    const fromStartY = event.clientY - state.startY;
    if (!state.axis &&
        Math.hypot(fromStartX, fromStartY) >= PETTING_AXIS_LOCK_THRESHOLD) {
      state.axis = Math.abs(fromStartX) >= Math.abs(fromStartY) ? "x" : "y";
      const initialDelta = state.axis === "x" ? fromStartX : fromStartY;
      state.direction = Math.sign(initialDelta);
    }

    if (state.axis) {
      const coordinate = state.axis === "x" ? event.clientX : event.clientY;
      const startCoordinate = state.axis === "x" ? state.startX : state.startY;
      const outwardTravel = (coordinate - startCoordinate) * state.direction;
      state.maxOutwardTravel = Math.max(state.maxOutwardTravel, outwardTravel);
      const reversalTravel = state.maxOutwardTravel - outwardTravel;
      state.phase = "stroking";

      if (state.maxOutwardTravel >= PETTING_MIN_OUTWARD_TRAVEL &&
          reversalTravel >= PETTING_MIN_REVERSAL_TRAVEL &&
          state.pathLength >= PETTING_MIN_PATH_LENGTH) {
        state.phase = "completed";
        showPettingResponse();
        notifyManualActivity("petting");
        if (onSuccessfulPetting) {
          try {
            onSuccessfulPetting(Object.freeze({
              eventId: "dash-petting-" + (++pettingEventSequence),
              type: "successful-petting",
              timestamp: getTimestamp()
            }));
          } catch {
            // A failed personality callback must not interrupt the existing gesture response.
          }
        }
      }
    }

    state.lastX = event.clientX;
    state.lastY = event.clientY;
    event.preventDefault?.();
  }

  function handlePointerDown(event) {
    if (destroyed || pointerState || event.button !== 0 || event.isPrimary === false) return;
    if (!Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) return;

    suppressNextClick = false;
    const isPettingGesture = event.shiftKey === true && event.pointerType === "mouse";
    const pointerId = Number.isFinite(event.pointerId) ? event.pointerId : 1;
    pointerState = {
      pointerId,
      state: isPettingGesture ? "petting-pending" : "drag-pending",
      dragId: !isPettingGesture && diagnosticsBridge
        ? "drag-" + Date.now() + "-" + (++diagnosticDragSequence)
        : null,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      axis: null,
      direction: 0,
      maxOutwardTravel: 0,
      pathLength: 0,
      phase: "pending"
    };

    if (isPettingGesture) {
      suppressNextClick = true;
      event.preventDefault?.();
    } else {
      recordDiagnostic(pointerState, "pointerdown", event);
    }

    try {
      characterElement.setPointerCapture?.(pointerId);
    } catch {
      pointerState = null;
    }
  }

  function handlePointerMove(event) {
    if (!pointerState || event.pointerId !== pointerState.pointerId) return;
    if (!Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) return;

    const state = pointerState;
    if (state.state.startsWith("petting-")) {
      handlePettingMove(state, event);
      if (state.phase === "stroking" || state.phase === "completed") {
        state.state = "petting-" + state.phase;
      } else if (state.phase === "cancelled") {
        state.state = "petting-cancelled";
      }
      return;
    }

    if (state.state === "drag-pending") {
      const distance = Math.hypot(
        event.clientX - state.startX,
        event.clientY - state.startY
      );
      if (distance < DRAG_THRESHOLD) return;

      state.state = "dragging";
      notifyManualActivity("dragging");
      pauseWalkingAnimation("drag");
      characterElement.classList?.add("is-dragging");
      desktopBridge?.beginWindowDrag();
      recordDiagnostic(state, "drag-start", event);
    }

    if (state.state !== "dragging") return;
    event.preventDefault?.();
    recordDiagnostic(state, "before-move", event, Boolean(desktopBridge));
    desktopBridge?.moveWindowDrag();
    recordDiagnostic(state, "after-move", event, Boolean(desktopBridge));
  }

  function finishPointer(event) {
    if (!pointerState || event.pointerId !== pointerState.pointerId) return;
    const state = pointerState;
    const isPettingGesture = state.state.startsWith("petting-");

    if (!isPettingGesture) recordDiagnostic(state, event.type, event);

    if (state.state === "dragging") {
      suppressNextClick = true;
      desktopBridge?.endWindowDrag();
      resumeWalkingAnimation("drag");
    } else if (isPettingGesture) {
      suppressNextClick = event.type === "pointerup";
    }

    pointerState = null;
    characterElement.classList?.remove("is-dragging");
  }

  function handlePettingAnimationEnd(event) {
    if (event.animationName === "dash-pet-response") {
      characterElement.classList?.remove("is-petted");
    }
  }

  function handleKeydown(event) {
    if (destroyed || event.repeat || event.isComposing) return;

    const target = event.target;
    const activeElement = documentRef?.activeElement;
    if (isEditableElement(target) || isEditableElement(activeElement)) return;

    switch (typeof event.key === "string" ? event.key.toLowerCase() : "") {
      case "y":
        notifyManualActivity("keyboard-yawn");
        controller.playOnce("yawn");
        break;
      case "s":
        notifyManualActivity("keyboard-stretch");
        controller.playOnce("stretch");
        break;
      case "z":
        notifyManualActivity("keyboard-sleep");
        if (controller.getCurrentState() !== "sleep") controller.playOnce("sleepStretch");
        break;
      case "r":
        if (controller.getCurrentState() === "walk") { notifyManualActivity("keyboard-reverse"); roamingController?.reverse(); }
        break;
      default:
        break;
    }
  }

  characterElement.addEventListener("click", handleCharacterClick);
  characterElement.addEventListener("pointerenter", handlePointerEnter);
  characterElement.addEventListener("pointerleave", handlePointerLeave);
  characterElement.addEventListener("pointerdown", handlePointerDown);
  characterElement.addEventListener("pointermove", handlePointerMove);
  characterElement.addEventListener("pointerup", finishPointer);
  characterElement.addEventListener("pointercancel", finishPointer);
  characterElement.addEventListener("lostpointercapture", finishPointer);
  characterElement.addEventListener("animationend", handlePettingAnimationEnd);
  characterElement.addEventListener("animationcancel", handlePettingAnimationEnd);
  keyboardTarget.addEventListener("keydown", handleKeydown);

  return Object.freeze({
    destroy() {
      if (destroyed) return;
      destroyed = true;
      const activePointer = pointerState;
      pointerState = null;
      if (activePointer?.state === "dragging") desktopBridge?.endWindowDrag();
      if (activePointer) {
        try {
          characterElement.releasePointerCapture?.(activePointer.pointerId);
        } catch {
          // Capture may already have been released or cancelled by the browser.
        }
      }
      suppressNextClick = false;
      characterElement.classList?.remove("is-dragging");
      characterElement.classList?.remove("is-petted");
      animationPauseReasons.clear();
      characterElement.removeEventListener("pointerenter", handlePointerEnter);
      characterElement.removeEventListener("pointerleave", handlePointerLeave);
      characterElement.removeEventListener("click", handleCharacterClick);
      characterElement.removeEventListener("pointerdown", handlePointerDown);
      characterElement.removeEventListener("pointermove", handlePointerMove);
      characterElement.removeEventListener("pointerup", finishPointer);
      characterElement.removeEventListener("pointercancel", finishPointer);
      characterElement.removeEventListener("lostpointercapture", finishPointer);
      characterElement.removeEventListener("animationend", handlePettingAnimationEnd);
      characterElement.removeEventListener("animationcancel", handlePettingAnimationEnd);
      keyboardTarget.removeEventListener("keydown", handleKeydown);
    }
  });
}

export { createCharacterInteractions };
