function isUsableFrameList(frames) {
  return Array.isArray(frames) &&
    frames.length > 0 &&
    frames.every((frame) => typeof frame === "string" && frame.trim().length > 0);
}

function createAnimationController({
  definitions,
  onFrame,
  initialState = "sleep",
  scheduler = {
    setTimeout: (callback, delay) => globalThis.setTimeout(callback, delay),
    clearTimeout: (timerId) => globalThis.clearTimeout(timerId)
  }
}) {
  if (!definitions || typeof definitions !== "object") {
    throw new TypeError("Animation definitions are required");
  }
  if (typeof onFrame !== "function") {
    throw new TypeError("onFrame must be a function");
  }
  if (!scheduler || typeof scheduler.setTimeout !== "function" ||
      typeof scheduler.clearTimeout !== "function") {
    throw new TypeError("A timer scheduler with setTimeout and clearTimeout is required");
  }

  const initialDefinition = definitions[initialState];
  if (!initialDefinition || initialDefinition.type !== "persistent" ||
      !isUsableFrameList(initialDefinition.frames)) {
    throw new Error(`Initial animation state "${initialState}" is unavailable`);
  }

  let currentState = initialState;
  let frameIndex = 0;
  let activeTimer = null;
  let generation = 0;
  let playingOneShot = false;
  let destroyed = false;

  function cancelTimer() {
    if (activeTimer !== null) {
      scheduler.clearTimeout(activeTimer);
      activeTimer = null;
    }
    generation += 1;
  }

  function emitCurrentFrame(definition) {
    const frames = isUsableFrameList(definition.frames) ? definition.frames : [];
    onFrame(frames[frameIndex] || null, currentState);
  }

  function scheduleNext(definition) {
    if (destroyed || !definition.loop && definition.type !== "one-shot") return;

    const playbackGeneration = generation;
    const delay = Number.isFinite(definition.frameDurationMs) && definition.frameDurationMs >= 0
      ? definition.frameDurationMs
      : 0;

    activeTimer = scheduler.setTimeout(() => {
      if (destroyed || playbackGeneration !== generation) return;
      activeTimer = null;
      advance(definition, playbackGeneration);
    }, delay);
  }

  function startPersistent(stateName, allowMissingFrames = false) {
    const definition = definitions[stateName];
    if (!definition || definition.type !== "persistent") return false;

    const hasFrames = isUsableFrameList(definition.frames);
    if (!hasFrames && !allowMissingFrames) return false;

    cancelTimer();
    currentState = stateName;
    frameIndex = 0;
    playingOneShot = false;
    emitCurrentFrame(definition);

    if (hasFrames && definition.loop) scheduleNext(definition);
    return true;
  }

  function advance(definition, playbackGeneration) {
    if (destroyed || playbackGeneration !== generation) return;

    frameIndex += 1;
    if (frameIndex >= definition.frames.length) {
      if (definition.type === "one-shot") {
        startPersistent(definition.nextState, true);
        return;
      }
      frameIndex = 0;
    }

    emitCurrentFrame(definition);
    if (definition.loop || definition.type === "one-shot") scheduleNext(definition);
  }

  function requestState(stateName) {
    if (destroyed || playingOneShot) return false;
    const definition = definitions[stateName];
    if (!definition || definition.type !== "persistent" ||
        !isUsableFrameList(definition.frames)) {
      return false;
    }
    return startPersistent(stateName);
  }

  function playOnce(stateName) {
    if (destroyed || playingOneShot) return false;

    const definition = definitions[stateName];
    if (!definition || definition.type !== "one-shot" ||
        !isUsableFrameList(definition.frames)) {
      return false;
    }

    const nextDefinition = definitions[definition.nextState];
    if (!nextDefinition || nextDefinition.type !== "persistent") return false;

    cancelTimer();
    currentState = stateName;
    frameIndex = 0;
    playingOneShot = true;
    emitCurrentFrame(definition);
    scheduleNext(definition);
    return true;
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    playingOneShot = false;
    cancelTimer();
  }

  emitCurrentFrame(initialDefinition);
  // Unlike later transitions, construction does not pass through
  // startPersistent(). Start the initial looping state explicitly.
  if (initialDefinition.loop) scheduleNext(initialDefinition);

  return Object.freeze({
    requestState,
    playOnce,
    getCurrentState: () => currentState,
    destroy
  });
}

export { createAnimationController };
