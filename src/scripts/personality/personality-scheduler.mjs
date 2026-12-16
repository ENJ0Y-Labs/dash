function createPersonalityScheduler({
  coordinator, getTimestamp, intervalMs = 60_000,
  schedule = globalThis.setInterval, cancel = globalThis.clearInterval, onError = null
} = {}) {
  if (!coordinator || typeof coordinator.advanceTo !== "function" || typeof coordinator.rebaseTimestamp !== "function") {
    throw new TypeError("A personality coordinator with timestamp methods is required");
  }
  if (typeof getTimestamp !== "function") throw new TypeError("A monotonic timestamp provider is required");
  if (typeof intervalMs !== "number" || !Number.isFinite(intervalMs) || intervalMs <= 0) throw new RangeError("Scheduler interval must be a finite positive number");
  if (typeof schedule !== "function" || typeof cancel !== "function") throw new TypeError("Scheduler timer functions are required");
  if (onError !== null && typeof onError !== "function") throw new TypeError("onError must be a function when provided");

  let timerId;
  let running = false;
  let suspended = false;
  let destroyed = false;

  function reportError(error) {
    try { onError?.(error); } catch { /* Error reporting must not break lifecycle cleanup. */ }
  }
  function stop() {
    if (!running) return false;
    cancel(timerId);
    timerId = undefined;
    running = false;
    return true;
  }
  function tick() {
    if (destroyed || suspended || !running) return;
    try { coordinator.advanceTo(getTimestamp()); }
    catch (error) { stop(); reportError(error); }
  }
  function start() {
    if (destroyed || suspended || running) return false;
    timerId = schedule(tick, intervalMs);
    running = true;
    return true;
  }
  function suspend() {
    if (destroyed || suspended) return false;
    suspended = true;
    stop();
    try { coordinator.advanceTo(getTimestamp()); }
    catch (error) { reportError(error); }
    return true;
  }
  function resume() {
    if (destroyed || !suspended) return false;
    let timestamp;
    try {
      timestamp = getTimestamp();
    } catch {
      try {
        timestamp = getTimestamp();
      } catch (error) {
        reportError(error);
        return false;
      }
    }
    try { coordinator.rebaseTimestamp(timestamp); }
    catch (error) { reportError(error); return false; }
    suspended = false;
    return start();
  }
  function destroy() {
    if (destroyed) return;
    stop();
    suspended = true;
    destroyed = true;
  }
  return Object.freeze({ start, suspend, resume, destroy, isRunning: () => running, isSuspended: () => suspended });
}
export { createPersonalityScheduler };
