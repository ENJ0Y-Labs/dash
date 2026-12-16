const INITIAL_ROAMING_DIRECTION = 1;

function createCharacterRoamingController({
  characterElement,
  desktopBridge,
  initialDirection = INITIAL_ROAMING_DIRECTION
}) {
  if (!characterElement || !characterElement.style ||
      typeof characterElement.style.setProperty !== "function") {
    throw new TypeError("A character element with style support is required");
  }
  const requiredMethods = [
    "startRoaming",
    "setRoamingDirection",
    "stopRoaming",
    "pauseRoaming",
    "resumeRoaming"
  ];
  if (!desktopBridge || requiredMethods.some((method) =>
    typeof desktopBridge[method] !== "function"
  )) {
    throw new TypeError("The desktop bridge must provide scoped roaming capabilities");
  }
  if (initialDirection !== 1 && initialDirection !== -1) {
    throw new TypeError("The initial roaming direction must be 1 or -1");
  }

  let direction = initialDirection;
  let started = false;
  let startGeneration = 0;
  let startPromise = null;
  const pauseReasons = new Set();

  function applyFacing() {
    characterElement.style.setProperty("--dash-facing-scale", String(direction));
  }

  async function start() {
    if (started) return false;
    if (startPromise) return startPromise;
    const generation = ++startGeneration;
    const requestedDirection = direction;
    applyFacing();
    const pending = Promise.resolve().then(() => desktopBridge.startRoaming(requestedDirection));
    startPromise = pending;
    try {
      const acknowledgement = await pending;
      if (generation !== startGeneration) return false;
      if (acknowledgement !== true && acknowledgement?.started !== true) {
        throw new Error("The main process did not acknowledge roaming startup");
      }
      started = true;
      for (const reason of pauseReasons) desktopBridge.pauseRoaming(reason);
      return true;
    } catch (error) {
      if (generation === startGeneration) {
        started = false;
        try { desktopBridge.stopRoaming(); } catch { /* Best-effort rollback. */ }
      }
      throw error;
    } finally {
      if (generation === startGeneration) startPromise = null;
    }
  }

  function pause(reason = "animation") {
    if (reason !== "animation" && reason !== "hover") return false;
    if (pauseReasons.has(reason)) return false;
    pauseReasons.add(reason);
    if (!started) return true;
    return desktopBridge.pauseRoaming(reason);
  }

  function resume(reason = "animation") {
    if (reason !== "animation" && reason !== "hover") return false;
    if (!pauseReasons.delete(reason)) return false;
    if (!started) return true;
    return desktopBridge.resumeRoaming(reason);
  }

  function stop() {
    const wasActive = started || startPromise !== null;
    startGeneration += 1;
    startPromise = null;
    started = false;
    pauseReasons.clear();
    if (wasActive) desktopBridge.stopRoaming();
    return wasActive;
  }

  function reverse() {
    if (!started) return false;
    direction *= -1;
    applyFacing();
    desktopBridge.setRoamingDirection(direction);
    return direction;
  }

  return Object.freeze({
    start,
    pause,
    resume,
    stop,
    reverse,
    isStarted: () => started,
    getDirection: () => direction
  });
}

export { INITIAL_ROAMING_DIRECTION, createCharacterRoamingController };
