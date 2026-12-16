function isUsableFrameList(frames) {
  return Array.isArray(frames) &&
    frames.length > 0 &&
    frames.every((frame) => typeof frame === "string" && frame.trim().length > 0);
}

function createAnimationController({
  definitions,
  onFrame,
  initialState = "sleep",
  onStateChange = () => {},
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
  if (typeof onStateChange !== "function") {
    throw new TypeError("onStateChange must be a function");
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
  let paused = false;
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
    if (destroyed || paused || !definition.loop && definition.type !== "one-shot") return;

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
    const previousState = currentState;
    currentState = stateName;
    frameIndex = 0;
    playingOneShot = false;
    paused = false;
    if (previousState !== currentState) onStateChange(currentState, previousState);
    emitCurrentFrame(definition);

    if (hasFrames && definition.loop) scheduleNext(definition);
    return true;
  }

  function advance(definition, playbackGeneration) {
    if (destroyed || playbackGeneration !== generation) return;

    frameIndex += 1;
    if (frameIndex >= definition.frames.length) {
      if (definition.type === "one-shot") {
        const nextDefinition = definitions[definition.nextState];
        if (nextDefinition?.type === "one-shot" && isUsableFrameList(nextDefinition.frames)) {
          cancelTimer();
          const previousState = currentState;
          currentState = definition.nextState;
          frameIndex = 0;
          playingOneShot = true;
          if (previousState !== currentState) onStateChange(currentState, previousState);
          emitCurrentFrame(nextDefinition);
          scheduleNext(nextDefinition);
        } else {
          startPersistent(definition.nextState, true);
        }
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
    if (!nextDefinition || !["persistent", "one-shot"].includes(nextDefinition.type)) return false;

    cancelTimer();
    const previousState = currentState;
    currentState = stateName;
    frameIndex = 0;
    playingOneShot = true;
    paused = false;
    if (previousState !== currentState) onStateChange(currentState, previousState);
    emitCurrentFrame(definition);
    scheduleNext(definition);
    return true;
  }

  function pause() {
    if (destroyed || paused) return false;
    paused = true;
    cancelTimer();
    return true;
  }

  function resume() {
    if (destroyed || !paused) return false;
    paused = false;
    const definition = definitions[currentState];
    if (definition && (definition.loop || definition.type === "one-shot")) {
      scheduleNext(definition);
    }
    return true;
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    paused = false;
    playingOneShot = false;
    cancelTimer();
  }

  emitCurrentFrame(initialDefinition);
  onStateChange(currentState, null);
  // Unlike later transitions, construction does not pass through
  // startPersistent(). Start the initial looping state explicitly.
  if (initialDefinition.loop) scheduleNext(initialDefinition);

  return Object.freeze({
    requestState,
    playOnce,
    getCurrentState: () => currentState,
    isPlayingOneShot: () => playingOneShot,
    pause,
    resume,
    destroy
  });
}

export { createAnimationController };
