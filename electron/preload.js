const { contextBridge, ipcRenderer } = require("electron");

function beginWindowDrag() {
  ipcRenderer.send("dash:begin-window-drag");
  return true;
}

function moveWindowDrag() {
  ipcRenderer.send("dash:move-window-drag");
  return true;
}

function endWindowDrag() {
  ipcRenderer.send("dash:end-window-drag");
  return true;
}

function exitApp() {
  ipcRenderer.send("dash:exit-app");
  return true;
}

function startRoaming(direction) {
  if (direction !== 1 && direction !== -1) return false;
  ipcRenderer.send("dash:start-roaming", direction);
  return true;
}

function setRoamingDirection(direction) {
  if (direction !== 1 && direction !== -1) return false;
  ipcRenderer.send("dash:set-roaming-direction", direction);
  return true;
}

function stopRoaming() {
  ipcRenderer.send("dash:stop-roaming");
  return true;
}

function pauseRoaming(reason = "animation") {
  if (reason !== "animation" && reason !== "hover") return false;
  ipcRenderer.send("dash:pause-roaming", reason);
  return true;
}

function resumeRoaming(reason = "animation") {
  if (reason !== "animation" && reason !== "hover") return false;
  ipcRenderer.send("dash:resume-roaming", reason);
  return true;
}

function onPowerStateChanged(callback) {
  if (typeof callback !== "function") return () => {};
  const listener = (_event, state) => {
    if (state === "suspend" || state === "resume") callback(state);
  };
  ipcRenderer.on("dash:power-state", listener);
  return () => ipcRenderer.removeListener("dash:power-state", listener);
}

function onRoamingVisibilityChanged(callback) {
  if (typeof callback !== "function") return () => {};
  const listener = (_event, hidden) => {
    if (typeof hidden === "boolean") callback(hidden);
  };
  ipcRenderer.on("dash:roaming-visibility", listener);
  return () => ipcRenderer.removeListener("dash:roaming-visibility", listener);
}

contextBridge.exposeInMainWorld("dash", Object.freeze({
  beginWindowDrag,
  moveWindowDrag,
  endWindowDrag,
  exitApp,
  startRoaming,
  setRoamingDirection,
  stopRoaming,
  pauseRoaming,
  resumeRoaming,
  onRoamingVisibilityChanged,
  onPowerStateChanged
}));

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
