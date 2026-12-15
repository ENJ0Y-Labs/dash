const POWER_STATE_CHANNEL = "dash:power-state";
const NANOSECONDS_PER_MILLISECOND = 1_000_000n;

function createPowerStatePublisher({ powerMonitor, getWebContents, monotonicNow = () => process.hrtime.bigint() } = {}) {
  if (!powerMonitor || typeof powerMonitor.on !== "function" || typeof powerMonitor.removeListener !== "function") throw new TypeError("A power monitor event source is required");
  if (typeof getWebContents !== "function") throw new TypeError("A webContents provider is required");
  if (typeof monotonicNow !== "function") throw new TypeError("A monotonic clock is required");

  let destroyed = false;
  let suspended = false;
  let ignoreNextSuspend = false;
  let activeElapsedNs = 0n;
  let lastReturnedActiveNs = 0n;
  let notificationSequence = 0;
  let lastObservedNs = monotonicNow();
  if (typeof lastObservedNs !== "bigint" || lastObservedNs < 0n) throw new TypeError("The monotonic clock must return a non-negative bigint");
  let activeSinceNs = lastObservedNs;

  function readMonotonicNow() {
    const value = monotonicNow();
    if (typeof value !== "bigint" || value < lastObservedNs) throw new RangeError("The monotonic clock returned an invalid or backwards value");
    lastObservedNs = value;
    return value;
  }
  function publish(state) {
    try {
      const contents = getWebContents();
      if (!contents || typeof contents.send !== "function" || contents.isDestroyed?.() === true) return;
      contents.send(POWER_STATE_CHANNEL, Object.freeze({ state, sequence: ++notificationSequence }));
    } catch {
      // Power notifications are best-effort; the active clock is authoritative.
    }
  }
  function handleSuspend() {
    if (destroyed || suspended) return;
    if (ignoreNextSuspend) {
      // A delayed suspend callback from before the most recent resume is
      // indistinguishable from a new suspend. Ignore it conservatively: the
      // next resume will rebase from the last timestamp already returned.
      ignoreNextSuspend = false;
      return;
    }
    let now;
    try {
      now = readMonotonicNow();
    } catch {
      // Do not change clock state on a failed read. A later resume can rebase safely.
      return;
    }
    const candidate = activeElapsedNs + now - activeSinceNs;
    activeElapsedNs = candidate > lastReturnedActiveNs ? candidate : lastReturnedActiveNs;
    suspended = true;
    publish("suspend");
  }
  function handleResume() {
    if (destroyed) return;
    let now;
    try {
      now = readMonotonicNow();
    } catch {
      // Preserve all existing clock state. A subsequent valid resume can recover.
      return;
    }

    // A suspend callback can itself be delayed until after Windows resumes.
    // Its clock reading would then include sleep. Keep only time already
    // returned to the renderer, which is the last verifiable awake-time
    // boundary, regardless of whether a suspend callback was observed.
    activeElapsedNs = lastReturnedActiveNs;
    activeSinceNs = now;
    suspended = false;
    ignoreNextSuspend = true;
    publish("resume");
  }
  const handlers = new Map([["suspend", handleSuspend], ["resume", handleResume]]);
  for (const [state, handler] of handlers) powerMonitor.on(state, handler);

  function getActiveTimestamp() {
    if (destroyed || suspended) {
      lastReturnedActiveNs = activeElapsedNs > lastReturnedActiveNs ? activeElapsedNs : lastReturnedActiveNs;
      return Number(lastReturnedActiveNs) / Number(NANOSECONDS_PER_MILLISECOND);
    }
    const now = readMonotonicNow();
    const candidate = activeElapsedNs + now - activeSinceNs;
    if (candidate > lastReturnedActiveNs) lastReturnedActiveNs = candidate;
    return Number(lastReturnedActiveNs) / Number(NANOSECONDS_PER_MILLISECOND);
  }
  return Object.freeze({
    getActiveTimestamp,
    isSuspended: () => suspended,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      for (const [state, handler] of handlers) powerMonitor.removeListener(state, handler);
      handlers.clear();
    }
  });
}

function createActiveTimestampRequestHandler({ getTimestamp, isTrustedSender } = {}) {
  if (typeof getTimestamp !== "function" || typeof isTrustedSender !== "function") throw new TypeError("Timestamp and trusted-sender validators are required");
  return (event, ...args) => {
    if (args.length !== 0) {
      event.returnValue = null;
      return;
    }
    try {
      if (!isTrustedSender(event)) {
        event.returnValue = null;
        return;
      }
      const timestamp = getTimestamp();
      event.returnValue = typeof timestamp === "number" && Number.isFinite(timestamp) && timestamp >= 0
        ? timestamp
        : null;
    } catch {
      event.returnValue = null;
    }
  };
}
module.exports = { createPowerStatePublisher, createActiveTimestampRequestHandler };
