function isTrustedDashSender(event, mainWindow) {
  if (!event || !mainWindow || mainWindow.isDestroyed?.()) return false;
  if (event.sender !== mainWindow.webContents) return false;
  if (!event.senderFrame || event.senderFrame !== event.sender.mainFrame) return false;

  try {
    const url = new URL(event.senderFrame.url);
    return url.protocol === "app:" &&
      url.hostname === "dash" &&
      url.host === "dash" &&
      url.pathname === "/index.html" &&
      url.username === "" &&
      url.password === "" &&
      url.port === "";
  } catch {
    return false;
  }
}

function clampWindowPosition(bounds, workArea) {
  const values = [
    bounds?.x, bounds?.y, bounds?.width, bounds?.height,
    workArea?.x, workArea?.y, workArea?.width, workArea?.height
  ];
  if (!values.every(Number.isFinite) || bounds.width <= 0 || bounds.height <= 0 ||
      workArea.width <= 0 || workArea.height <= 0) {
    throw new TypeError("Valid window bounds and display work area are required");
  }

  const minX = workArea.x;
  const minY = workArea.y;
  const maxX = Math.max(minX, workArea.x + workArea.width - bounds.width);
  const maxY = Math.max(minY, workArea.y + workArea.height - bounds.height);
  return {
    x: Math.round(Math.min(maxX, Math.max(minX, bounds.x))),
    y: Math.round(Math.min(maxY, Math.max(minY, bounds.y)))
  };
}

function createWindowDragController({
  getCursorScreenPoint,
  getWindowPosition,
  setWindowPosition,
  getDisplayNearestPoint,
  width,
  height
}) {
  if (typeof getCursorScreenPoint !== "function" ||
      typeof getWindowPosition !== "function" ||
      typeof setWindowPosition !== "function" ||
      typeof getDisplayNearestPoint !== "function" ||
      !Number.isInteger(width) || width <= 0 ||
      !Number.isInteger(height) || height <= 0) {
    throw new TypeError("Valid window drag dependencies and fixed dimensions are required");
  }

  let cursorOffset = null;
  let lastTarget = null;

  function begin() {
    const cursor = getCursorScreenPoint();
    const position = getWindowPosition();
    if (!cursor || !Number.isFinite(cursor.x) || !Number.isFinite(cursor.y) ||
        !Array.isArray(position) || position.length < 2 ||
        !Number.isFinite(position[0]) || !Number.isFinite(position[1])) {
      return false;
    }

    cursorOffset = {
      x: cursor.x - position[0],
      y: cursor.y - position[1]
    };
    lastTarget = { x: position[0], y: position[1] };
    return true;
  }

  function move() {
    if (!cursorOffset) return false;

    const cursor = getCursorScreenPoint();
    if (!cursor || !Number.isFinite(cursor.x) || !Number.isFinite(cursor.y)) return false;

    const proposedBounds = {
      x: cursor.x - cursorOffset.x,
      y: cursor.y - cursorOffset.y,
      width,
      height
    };
    const center = {
      x: proposedBounds.x + width / 2,
      y: proposedBounds.y + height / 2
    };
    const display = getDisplayNearestPoint(center);
    if (!display?.workArea) return false;

    const target = clampWindowPosition(proposedBounds, display.workArea);
    if (target.x === lastTarget.x && target.y === lastTarget.y) return false;

    // Save the absolute target, not a delta. Repeated samples of a stationary
    // cursor therefore cannot accumulate rounding error or cause oscillation.
    lastTarget = target;
    setWindowPosition(target.x, target.y);
    return true;
  }

  function end() {
    cursorOffset = null;
    lastTarget = null;
  }

  return Object.freeze({ begin, move, end, isDragging: () => cursorOffset !== null });
}

module.exports = {
  clampWindowPosition,
  createWindowDragController,
  isTrustedDashSender
};
