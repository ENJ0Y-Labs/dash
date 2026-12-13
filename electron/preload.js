const { contextBridge, ipcRenderer } = require("electron");

const MAX_MOVEMENT_DELTA = 200;

function moveWindowBy(deltaX, deltaY) {
  if (!Number.isFinite(deltaX) || !Number.isFinite(deltaY) ||
      Math.abs(deltaX) > MAX_MOVEMENT_DELTA ||
      Math.abs(deltaY) > MAX_MOVEMENT_DELTA) {
    return false;
  }

  ipcRenderer.send("dash:move-window", { deltaX, deltaY });
  return true;
}

contextBridge.exposeInMainWorld("dash", Object.freeze({ moveWindowBy }));

// Exposed only when the main process explicitly enables local development diagnostics.
if (process.argv.includes("--dash-diagnostics")) {
  contextBridge.exposeInMainWorld("dashDiagnostics", Object.freeze({
    recordDragEvent(request) {
      if (!request || typeof request !== "object" || Array.isArray(request)) return false;
      ipcRenderer.send("dash:drag-diagnostic", request);
      return true;
    }
  }));
}
