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

  function applyFacing() {
    characterElement.style.setProperty("--dash-facing-scale", String(direction));
  }

  function start() {
    if (started) return false;
    started = true;
    applyFacing();
    desktopBridge.startRoaming(direction);
    return true;
  }

  function pause(reason = "animation") {
    if (!started) return false;
    return desktopBridge.pauseRoaming(reason);
  }

  function resume(reason = "animation") {
    if (!started) return false;
    return desktopBridge.resumeRoaming(reason);
  }

  function stop() {
    if (!started) return false;
    started = false;
    desktopBridge.stopRoaming();
    return true;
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
