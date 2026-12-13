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

contextBridge.exposeInMainWorld("dash", Object.freeze({
  beginWindowDrag,
  moveWindowDrag,
  endWindowDrag,
  exitApp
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
