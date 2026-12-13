const DEFAULT_ROAMING_CONFIG = Object.freeze({
  speedPxPerSecond: 80,
  updateIntervalMs: 33,
  hiddenDurationMs: 1000
});

function isValidRoamingDirection(direction) {
  return direction === 1 || direction === -1;
}

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value));
}

function createWindowRoamingController({
  getWindowBounds,
  getPrimaryDisplayWorkArea,
  setWindowPosition,
  onVisibilityChange = () => {},
  now = () => performance.now(),
  scheduler = {
    setTimeout: (callback, delay) => globalThis.setTimeout(callback, delay),
    clearTimeout: (timerId) => globalThis.clearTimeout(timerId)
  },
  width,
  height,
  config = DEFAULT_ROAMING_CONFIG
}) {
  if (typeof getWindowBounds !== "function" ||
      typeof getPrimaryDisplayWorkArea !== "function" ||
      typeof setWindowPosition !== "function" ||
      typeof onVisibilityChange !== "function" ||
      typeof now !== "function" ||
      !scheduler || typeof scheduler.setTimeout !== "function" ||
      typeof scheduler.clearTimeout !== "function" ||
      !Number.isInteger(width) || width <= 0 ||
      !Number.isInteger(height) || height <= 0) {
    throw new TypeError("Valid roaming dependencies and fixed window dimensions are required");
  }

  if (!config ||
      !Number.isFinite(config.speedPxPerSecond) || config.speedPxPerSecond <= 0 ||
      !Number.isFinite(config.updateIntervalMs) || config.updateIntervalMs < 16 ||
      !Number.isFinite(config.hiddenDurationMs) || config.hiddenDurationMs < 0) {
    throw new TypeError("A valid roaming configuration is required");
  }

  let active = false;
  const pauseReasons = new Set();
  let hidden = false;
  let reentering = false;
  let destroyed = false;
  let direction = 1;
  let currentX = null;
  let frameTimer = null;
  let hiddenTimer = null;
  let lastTickAt = null;
  let hiddenStartedAt = null;
  let hiddenRemainingMs = config.hiddenDurationMs;

  function readDisplay() {
    const area = getPrimaryDisplayWorkArea();
    const values = [area?.x, area?.y, area?.width, area?.height];
    if (!values.every(Number.isFinite) || area.width <= 0 || area.height <= 0) {
      throw new TypeError("The primary display work area is invalid");
    }
    return area;
  }

  function readBounds() {
    const bounds = getWindowBounds();
    if (!bounds || ![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite) ||
        bounds.width !== width || bounds.height !== height) {
      throw new TypeError("The roaming window bounds are invalid");
    }
    return bounds;
  }

  function clearFrameTimer() {
    if (frameTimer !== null) {
      scheduler.clearTimeout(frameTimer);
      frameTimer = null;
    }
  }

  function clearHiddenTimer() {
    if (hiddenTimer !== null) {
      scheduler.clearTimeout(hiddenTimer);
      hiddenTimer = null;
    }
  }

  function setHidden(nextHidden) {
    if (hidden === nextHidden) return;
    hidden = nextHidden;
    onVisibilityChange(hidden);
  }

  function applyPosition(x, requestedY, area) {
    const minimumX = area.x - width;
    const maximumX = area.x + area.width;
    const minimumY = area.y;
    const maximumY = Math.max(minimumY, area.y + area.height - height);
    if (!Number.isFinite(x) || !Number.isFinite(requestedY) ||
        x < minimumX || x > maximumX) {
      throw new RangeError("The calculated roaming position is outside the primary display range");
    }

    const y = Math.round(clamp(requestedY, minimumY, maximumY));
    const nextX = Math.round(x);
    const current = readBounds();
    if (current.x !== nextX || current.y !== y) setWindowPosition(nextX, y);
    return { x: nextX, y };
  }

  function isWindowOnPrimaryDisplay(bounds, area) {
    const centerX = bounds.x + bounds.width / 2;
    const centerY = bounds.y + bounds.height / 2;
    return centerX >= area.x && centerX < area.x + area.width &&
      centerY >= area.y && centerY < area.y + area.height;
  }

  function scheduleFrame() {
    if (!active || pauseReasons.size > 0 || hidden && !reentering || destroyed || frameTimer !== null) return;
    frameTimer = scheduler.setTimeout(tick, config.updateIntervalMs);
  }

  function scheduleHiddenReturn() {
    if (!active || pauseReasons.size > 0 || !hidden || destroyed || hiddenTimer !== null) return;
    hiddenStartedAt = now();
    hiddenTimer = scheduler.setTimeout(() => {
      hiddenTimer = null;
      if (!active || pauseReasons.size > 0 || !hidden || destroyed) return;

      const area = readDisplay();
      const bounds = readBounds();
      const returnX = direction === 1 ? area.x - width : area.x + area.width;
      currentX = returnX;
      applyPosition(returnX, bounds.y, area);
      hiddenRemainingMs = config.hiddenDurationMs;
      reentering = true;
      lastTickAt = now();
      scheduleFrame();
    }, hiddenRemainingMs);
  }

  function enterHidden(x, y, area) {
    currentX = x;
    applyPosition(x, y, area);
    hiddenRemainingMs = config.hiddenDurationMs;
    reentering = false;
    setHidden(true);
    scheduleHiddenReturn();
  }

  function tick() {
    frameTimer = null;
    if (!active || pauseReasons.size > 0 || hidden && !reentering || destroyed) return;

    const currentTime = now();
    const elapsedSeconds = Math.max(0, (currentTime - lastTickAt) / 1000);
    lastTickAt = currentTime;

    const area = readDisplay();
    const bounds = readBounds();
    const nextX = (currentX ?? bounds.x) + direction * config.speedPxPerSecond * elapsedSeconds;
    const rightBoundary = area.x + area.width;

    if (direction === 1 && nextX >= rightBoundary) {
      enterHidden(area.x - width, bounds.y, area);
      return;
    }
    if (direction === -1 && nextX + width <= area.x) {
      enterHidden(rightBoundary, bounds.y, area);
      return;
    }

    const safeX = clamp(nextX, area.x - width, rightBoundary);
    currentX = safeX;
    applyPosition(safeX, bounds.y, area);
    if (reentering && (
      direction === 1 && safeX + width > area.x ||
      direction === -1 && safeX < rightBoundary
    )) {
      reentering = false;
      setHidden(false);
    }
    scheduleFrame();
  }

  function start(nextDirection = 1) {
    if (destroyed || !isValidRoamingDirection(nextDirection)) return false;
    if (active) return setDirection(nextDirection);

    const area = readDisplay();
    const bounds = readBounds();
    direction = nextDirection;
    active = true;
    pauseReasons.clear();
    hiddenRemainingMs = config.hiddenDurationMs;
    reentering = false;
    setHidden(false);

    const startX = clamp(bounds.x, area.x, area.x + area.width - width);
    const startY = clamp(bounds.y, area.y, area.y + area.height - height);
    currentX = startX;
    applyPosition(startX, startY, area);
    lastTickAt = now();
    scheduleFrame();
    return true;
  }

  function setDirection(nextDirection) {
    if (destroyed || !isValidRoamingDirection(nextDirection)) return false;
    direction = nextDirection;
    if (active && pauseReasons.size === 0 && !hidden) lastTickAt = now();
    return true;
  }

  function pause(reason = "manual") {
    if (destroyed || !active ||
        !["manual", "drag", "animation", "hover", "display"].includes(reason) ||
        pauseReasons.has(reason)) return false;

    const wasPaused = pauseReasons.size > 0;
    pauseReasons.add(reason);
    if (!wasPaused) {
      currentX = readBounds().x;
      clearFrameTimer();
      if (hidden && hiddenTimer !== null) {
        hiddenRemainingMs = Math.max(0, hiddenRemainingMs - (now() - hiddenStartedAt));
        clearHiddenTimer();
      }
      lastTickAt = null;
    }
    return true;
  }

  function resume(reason = "manual") {
    if (destroyed || !active || !pauseReasons.has(reason)) return false;
    pauseReasons.delete(reason);

    const area = readDisplay();
    const bounds = readBounds();
    if (hidden || isWindowOnPrimaryDisplay(bounds, area)) pauseReasons.delete("display");
    else pauseReasons.add("display");
    if (pauseReasons.size > 0) return true;

    currentX = bounds.x;
    if (hidden && reentering) scheduleFrame();
    else if (hidden) scheduleHiddenReturn();
    else {
      lastTickAt = now();
      scheduleFrame();
    }
    return true;
  }

  function stop() {
    if (!active && pauseReasons.size === 0 && !hidden) return false;
    active = false;
    pauseReasons.clear();
    currentX = null;
    clearFrameTimer();
    clearHiddenTimer();
    lastTickAt = null;
    hiddenRemainingMs = config.hiddenDurationMs;
    reentering = false;
    setHidden(false);
    return true;
  }

  function destroy() {
    if (destroyed) return;
    stop();
    destroyed = true;
  }

  return Object.freeze({
    start,
    setDirection,
    pause,
    resume,
    stop,
    destroy,
    getState: () => Object.freeze({ active, paused: pauseReasons.size > 0, hidden, reentering, direction })
  });
}

module.exports = {
  DEFAULT_ROAMING_CONFIG,
  createWindowRoamingController,
  isValidRoamingDirection
};
