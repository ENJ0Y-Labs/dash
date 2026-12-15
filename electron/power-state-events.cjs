const POWER_STATE_CHANNEL = "dash:power-state";
const POWER_STATES = Object.freeze(["suspend", "resume"]);

function createPowerStatePublisher({ powerMonitor, getWebContents } = {}) {
  if (!powerMonitor || typeof powerMonitor.on !== "function" || typeof powerMonitor.removeListener !== "function") {
    throw new TypeError("A power monitor event source is required");
  }
  if (typeof getWebContents !== "function") throw new TypeError("A webContents provider is required");
  let destroyed = false;
  const handlers = new Map();
  for (const state of POWER_STATES) {
    const handler = () => {
      if (destroyed) return;
      try {
        const contents = getWebContents();
        if (!contents || typeof contents.send !== "function" || contents.isDestroyed?.() === true) return;
        contents.send(POWER_STATE_CHANNEL, state);
      } catch {
        // Power notifications are best-effort during renderer shutdown.
      }
    };
    handlers.set(state, handler);
    powerMonitor.on(state, handler);
  }
  return Object.freeze({
    destroy() {
      if (destroyed) return;
      destroyed = true;
      for (const [state, handler] of handlers) powerMonitor.removeListener(state, handler);
      handlers.clear();
    }
  });
}
module.exports = { createPowerStatePublisher };
