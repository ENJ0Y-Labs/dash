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
