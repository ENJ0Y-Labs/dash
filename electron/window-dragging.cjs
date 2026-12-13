const MAX_MOVEMENT_DELTA = 200;

function isValidMovementRequest(request) {
  if (!request || typeof request !== "object" || Array.isArray(request)) return false;
  const keys = Object.keys(request);
  if (keys.length !== 2 || !keys.includes("deltaX") || !keys.includes("deltaY")) return false;
  return Number.isFinite(request.deltaX) &&
    Number.isFinite(request.deltaY) &&
    Math.abs(request.deltaX) <= MAX_MOVEMENT_DELTA &&
    Math.abs(request.deltaY) <= MAX_MOVEMENT_DELTA;
}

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

module.exports = {
  MAX_MOVEMENT_DELTA,
  clampWindowPosition,
  isTrustedDashSender,
  isValidMovementRequest
};
