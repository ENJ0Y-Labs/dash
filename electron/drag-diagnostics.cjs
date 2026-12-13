const ALLOWED_EVENTS = new Set(["pointerdown", "drag-start", "before-move", "after-move", "pointerup", "pointercancel", "lostpointercapture"]);
function isFiniteNumber(value, min = -100000, max = 100000) { return Number.isFinite(value) && value >= min && value <= max; }
function isRect(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const keys = ["x", "y", "width", "height", "top", "right", "bottom", "left"];
  return Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key) && isFiniteNumber(value[key])) && value.width >= 0 && value.height >= 0;
}
function isValidDragDiagnostic(request) {
  if (!request || typeof request !== "object" || Array.isArray(request) || Object.keys(request).length !== 4) return false;
  if (typeof request.dragId !== "string" || !/^drag-[0-9]{1,16}-[0-9]{1,8}$/.test(request.dragId) || !ALLOWED_EVENTS.has(request.event)) return false;
  const { renderer, pointer } = request;
  if (!renderer || typeof renderer !== "object" || Array.isArray(renderer) || Object.keys(renderer).length !== 7) return false;
  if (!isFiniteNumber(renderer.timestamp, 0, 1e12)) return false;
  if (!renderer.viewport || typeof renderer.viewport !== "object" || Object.keys(renderer.viewport).length !== 2 ||
      !isFiniteNumber(renderer.viewport.width, 0, 10000) || !isFiniteNumber(renderer.viewport.height, 0, 10000)) return false;
  if (!isFiniteNumber(renderer.devicePixelRatio, 0.1, 10) || !isRect(renderer.containerRect) || !isRect(renderer.imageRect)) return false;
  if (!renderer.naturalImage || typeof renderer.naturalImage !== "object" || Object.keys(renderer.naturalImage).length !== 2 ||
      !isFiniteNumber(renderer.naturalImage.width, 0, 100000) || !isFiniteNumber(renderer.naturalImage.height, 0, 100000)) return false;
  if (typeof renderer.computedTransform !== "string" || renderer.computedTransform.length > 128) return false;
  if (!pointer || typeof pointer !== "object" || Array.isArray(pointer) || Object.keys(pointer).length !== 7) return false;
  return ["clientX", "clientY", "movementX", "movementY", "sentDeltaX", "sentDeltaY"].every((key) => isFiniteNumber(pointer[key])) &&
    typeof pointer.sentMoveRequest === "boolean";
}
module.exports = { isValidDragDiagnostic };
