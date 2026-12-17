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
  return ipcRenderer.invoke("dash:start-roaming", direction).then((result) =>
    result === true || result?.started === true
  );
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

function isValidPersonalitySnapshot(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  try {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return false;
    const keys = Reflect.ownKeys(value);
    const expected = ["energy", "happiness", "hunger"];
    if (keys.length !== expected.length || !expected.every((key) => keys.includes(key))) return false;
    return expected.every((key) => {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      const current = descriptor?.value;
      return descriptor?.enumerable === true &&
        Object.hasOwn(descriptor, "value") &&
        typeof current === "number" &&
        Number.isFinite(current) &&
        current >= 0 &&
        current <= 100;
    });
  } catch {
    return false;
  }
}

function isValidWindowPosition(value) {
  if (value === null) return true;
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  try {
    const prototype = Object.getPrototypeOf(value);
    const keys = Reflect.ownKeys(value);
    if ((prototype !== Object.prototype && prototype !== null) ||
        keys.length !== 2 || !keys.includes("x") || !keys.includes("y")) return false;
    return ["x", "y"].every((key) => {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      return descriptor?.enumerable === true &&
        Object.hasOwn(descriptor, "value") &&
        Number.isSafeInteger(descriptor.value);
    });
  } catch {
    return false;
  }
}

function loadPersonalityState() {
  return ipcRenderer.invoke("dash:load-personality-state").then((snapshot) => {
    if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) return null;
    try {
      const prototype = Object.getPrototypeOf(snapshot);
      const keys = Reflect.ownKeys(snapshot);
      const stateDescriptor = Object.getOwnPropertyDescriptor(snapshot, "state");
      const positionDescriptor = Object.getOwnPropertyDescriptor(snapshot, "windowPosition");
      const writableDescriptor = Object.getOwnPropertyDescriptor(snapshot, "writable");
      if ((prototype !== Object.prototype && prototype !== null) ||
          keys.length !== 3 || !keys.includes("state") ||
          !keys.includes("windowPosition") || !keys.includes("writable") ||
          stateDescriptor?.enumerable !== true || !Object.hasOwn(stateDescriptor, "value") ||
          positionDescriptor?.enumerable !== true || !Object.hasOwn(positionDescriptor, "value") ||
          writableDescriptor?.enumerable !== true || !Object.hasOwn(writableDescriptor, "value") ||
          typeof writableDescriptor.value !== "boolean" ||
          !isValidPersonalitySnapshot(stateDescriptor.value) ||
          !isValidWindowPosition(positionDescriptor.value)) {
        return null;
      }
      const state = stateDescriptor.value;
      const position = positionDescriptor.value;
      return Object.freeze({
        state: Object.freeze({
          energy: state.energy,
          hunger: state.hunger,
          happiness: state.happiness
        }),
        windowPosition: position === null ? null : Object.freeze({ x: position.x, y: position.y }),
        writable: writableDescriptor.value
      });
    } catch {
      return null;
    }
  }).catch(() => null);
}

function savePersonalityState(snapshot) {
  if (!isValidPersonalitySnapshot(snapshot)) {
    return Promise.resolve(Object.freeze({ status: "invalid" }));
  }
  try {
    return ipcRenderer.invoke("dash:save-personality-state", {
      energy: snapshot.energy,
      hunger: snapshot.hunger,
      happiness: snapshot.happiness
    }).catch(() => Object.freeze({ status: "unavailable" }));
  } catch {
    return Promise.resolve(Object.freeze({ status: "unavailable" }));
  }
}

function getActiveTimestamp() {
  const timestamp = ipcRenderer.sendSync("dash:get-active-timestamp");
  if (typeof timestamp !== "number" || !Number.isFinite(timestamp) || timestamp < 0) {
    throw new Error("The main process did not provide a valid active timestamp");
  }
  return timestamp;
}

function onPowerStateChanged(callback) {
  if (typeof callback !== "function") return () => {};
  const listener = (_event, powerEvent) => {
    if (!powerEvent || typeof powerEvent !== "object" || Array.isArray(powerEvent)) return;
    const keys = Object.keys(powerEvent).sort();
    if (keys.length !== 2 || keys[0] !== "sequence" || keys[1] !== "state") return;
    if (!Number.isSafeInteger(powerEvent.sequence) || powerEvent.sequence <= 0) return;
    if (powerEvent.state === "suspend" || powerEvent.state === "resume") callback(powerEvent);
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
  onPowerStateChanged,
  getActiveTimestamp,
  loadPersonalityState,
  savePersonalityState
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
