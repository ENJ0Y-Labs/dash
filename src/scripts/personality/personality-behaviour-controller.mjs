import { evaluatePersonalityBehaviour } from "./personality-behaviour-policy.mjs";
const DEFAULTS = Object.freeze({ manualOverrideMs: 120_000, idleBeforeWalkingMs: 180_000, minimumWalkingMs: 60_000, decisionPollMs: 60_000, oneShotPollMs: 250 });
function createPersonalityBehaviourController({ coordinator, animationController, roamingController, getTimestamp, scheduler = { setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms), clearTimeout: (id) => globalThis.clearTimeout(id) }, onError = null, timings = {} } = {}) {
  if (!coordinator || typeof coordinator.getState !== "function" || typeof coordinator.subscribe !== "function") throw new TypeError("A personality coordinator is required");
  if (!animationController || typeof animationController.getCurrentState !== "function" || typeof animationController.requestState !== "function" || typeof animationController.playOnce !== "function" || typeof animationController.isPlayingOneShot !== "function") throw new TypeError("An animation controller with one-shot visibility is required");
  if (!roamingController || typeof roamingController.start !== "function" || typeof roamingController.stop !== "function") throw new TypeError("A roaming controller is required");
  if (typeof getTimestamp !== "function") throw new TypeError("A monotonic active timestamp provider is required");
  if (!scheduler || typeof scheduler.setTimeout !== "function" || typeof scheduler.clearTimeout !== "function") throw new TypeError("A timer scheduler is required");
  if (onError !== null && typeof onError !== "function") throw new TypeError("onError must be a function");
  const config = { ...DEFAULTS, ...timings };
  for (const key of Object.keys(DEFAULTS)) if (!Number.isFinite(config[key]) || config[key] <= 0) throw new RangeError("Invalid behaviour timing: " + key);
  let destroyed = false, suspended = false, timerId = null, generation = 0, unsubscribe = null;
  let sleepOwnership = null, overrideUntil = 0, idleSince = null, walkingStartedAt = null;
  let pendingAutonomousStart = false, pendingWakeOwnershipClear = false, roamingStartGeneration = 0;
  let walkingIsAutonomous = false;
  function report(error) { try { onError?.(error); } catch { /* Isolate error reporting. */ } }
  function timestamp() { const value = getTimestamp(); if (!Number.isFinite(value) || value < 0) throw new RangeError("Invalid active monotonic timestamp"); return value; }
  function cancelDeadline() { generation += 1; if (timerId !== null) scheduler.clearTimeout(timerId); timerId = null; }
  function scheduleAt(deadline) {
    if (destroyed || suspended) return;
    cancelDeadline();
    let now;
    try { now = timestamp(); } catch (error) { report(error); return; }
    const delay = Math.max(0, deadline - now), scheduledGeneration = generation;
    timerId = scheduler.setTimeout(() => { if (destroyed || suspended || scheduledGeneration !== generation) return; timerId = null; evaluate(); }, delay);
  }
  function schedulePoll(delay = config.decisionPollMs) {
    if (destroyed || suspended) return;
    try { scheduleAt(timestamp() + delay); } catch (error) { report(error); }
  }
  function stopRoaming() {
    roamingStartGeneration += 1;
    try { roamingController.stop(); } catch (error) { report(error); }
    walkingStartedAt = null;
    walkingIsAutonomous = false;
  }
  async function startRoamingForWalk(isAutonomous) {
    const requestGeneration = ++roamingStartGeneration;
    try {
      const started = await roamingController.start();
      if (destroyed || suspended || requestGeneration !== roamingStartGeneration || animationController.getCurrentState() !== "walk") { if (started) roamingController.stop(); return false; }
      if (started !== true) throw new Error("Native roaming startup was not acknowledged");
      walkingStartedAt = timestamp();
      if (isAutonomous) pendingAutonomousStart = false;
      schedulePoll(config.minimumWalkingMs);
      return true;
    } catch (error) {
      if (requestGeneration !== roamingStartGeneration || destroyed) return false;
      pendingAutonomousStart = false; stopRoaming();
      if (animationController.getCurrentState() === "walk") animationController.requestState("idle");
      report(error); schedulePoll(); return false;
    }
  }
  function handleAnimationStateChange(state) {
    if (destroyed) return;
    if (state === "walk") {
      const autonomous = pendingAutonomousStart;
      walkingIsAutonomous = autonomous;
      void startRoamingForWalk(autonomous);
      return;
    }
    if (state === "idle") {
      stopRoaming();
      try { idleSince = timestamp(); } catch (error) { idleSince = null; report(error); schedulePoll(); }
      if (pendingWakeOwnershipClear) { sleepOwnership = null; pendingWakeOwnershipClear = false; }
      evaluate(); return;
    }
    if (state === "sleep") { stopRoaming(); idleSince = null; pendingAutonomousStart = false; pendingWakeOwnershipClear = false; evaluate(); return; }
    if (["sleepStretch", "yawn", "wakeStretch", "stretch"].includes(state)) { cancelDeadline(); schedulePoll(config.oneShotPollMs); }
  }
  function beginManualOverride() {
    if (destroyed) return false;
    overrideUntil = timestamp() + config.manualOverrideMs; pendingAutonomousStart = false;
    scheduleAt(overrideUntil);
    return true;
  }
  function manualActivity(reason = "interaction") {
    if (destroyed) return false;
    if (typeof reason !== "string" || reason.length === 0 || reason.length > 64) throw new TypeError("A concise manual activity reason is required");
    return beginManualOverride();
  }
  function requestManualSleep() {
    if (destroyed) return false;
    beginManualOverride();
    if (animationController.isPlayingOneShot()) return false;
    sleepOwnership = "manual";
    if (animationController.getCurrentState() === "sleep") return true;
    return animationController.playOnce("sleepStretch");
  }
  function requestManualWake() {
    if (destroyed) return false;
    beginManualOverride();
    if (animationController.getCurrentState() !== "sleep" || animationController.isPlayingOneShot()) return false;
    pendingWakeOwnershipClear = true;
    const started = animationController.playOnce("yawn");
    if (!started) pendingWakeOwnershipClear = false;
    return started;
  }
  function evaluate() {
    if (destroyed || suspended) return false;
    let now;
    try { now = timestamp(); } catch (error) { report(error); schedulePoll(); return false; }
    if (now < overrideUntil) { scheduleAt(overrideUntil); return false; }
    const stateName = animationController.getCurrentState();
    if (animationController.isPlayingOneShot()) { schedulePoll(config.oneShotPollMs); return false; }
    let decision;
    try { decision = evaluatePersonalityBehaviour(coordinator.getState(), { isAutonomousWalking: walkingIsAutonomous }); }
    catch (error) { report(error); schedulePoll(); return false; }
    if (stateName === "sleep") {
      if (sleepOwnership === "behaviour" && decision.canWake) {
        pendingWakeOwnershipClear = true;
        if (!animationController.playOnce("yawn")) { pendingWakeOwnershipClear = false; schedulePoll(); return false; }
        schedulePoll(config.oneShotPollMs); return true;
      }
      if (sleepOwnership === "behaviour") schedulePoll();
      return false;
    }
    if (decision.shouldRest) {
      sleepOwnership = "behaviour"; pendingAutonomousStart = false; stopRoaming();
      const started = animationController.playOnce("sleepStretch");
      if (!started) schedulePoll(config.oneShotPollMs);
      return started;
    }
    if (stateName === "walk") {
      if (!walkingIsAutonomous) return false;
      if (decision.shouldStopWalking) {
        if (walkingStartedAt === null) schedulePoll(config.oneShotPollMs);
        else if (now >= walkingStartedAt + config.minimumWalkingMs) animationController.requestState("idle");
        else scheduleAt(walkingStartedAt + config.minimumWalkingMs);
        return false;
      }
      if (walkingStartedAt === null) schedulePoll(config.oneShotPollMs);
      else schedulePoll();
      return false;
    }
    if (stateName === "idle") {
      if (idleSince === null) idleSince = now;
      const deadline = idleSince + config.idleBeforeWalkingMs;
      if (now >= deadline && decision.canStartWalking) {
        pendingAutonomousStart = true;
        if (animationController.requestState("walk")) return true;
        pendingAutonomousStart = false;
      }
      scheduleAt(now >= deadline ? now + config.decisionPollMs : deadline);
    }
    return false;
  }
  function start() {
    if (destroyed || suspended || unsubscribe !== null) return false;
    unsubscribe = coordinator.subscribe(() => { if (!destroyed && !suspended) evaluate(); });
    if (animationController.getCurrentState() === "idle" && idleSince === null) idleSince = timestamp();
    evaluate(); return true;
  }
  function suspend() {
    if (destroyed || suspended) return false;
    suspended = true; cancelDeadline(); roamingStartGeneration += 1;
    try { roamingController.pause("animation"); } catch (error) { report(error); }
    return true;
  }
  function resume() {
    if (destroyed || !suspended) return false;
    let now;
    try { now = timestamp(); } catch (error) { report(error); return false; }
    suspended = false;
    if (animationController.getCurrentState() === "idle" && idleSince === null) idleSince = now;
    if (animationController.getCurrentState() === "walk") {
      const roamingIsStarted = typeof roamingController.isStarted === "function"
        ? roamingController.isStarted()
        : true;
      if (roamingIsStarted) {
        if (walkingStartedAt === null) walkingStartedAt = now;
        try { roamingController.resume("animation"); } catch (error) { report(error); }
      } else {
        walkingStartedAt = null;
        void startRoamingForWalk(false);
      }
    }
    evaluate(); return true;
  }
  function destroy() {
    if (destroyed) return;
    destroyed = true; cancelDeadline(); roamingStartGeneration += 1; unsubscribe?.(); unsubscribe = null;
    try { roamingController.stop(); } catch (error) { report(error); }
    walkingStartedAt = null; idleSince = null;
  }
  return Object.freeze({ start, evaluate, manualActivity, requestManualSleep, requestManualWake, handleAnimationStateChange, suspend, resume, destroy, getSleepOwnership: () => sleepOwnership, getManualOverrideUntil: () => overrideUntil, isSuspended: () => suspended, isDestroyed: () => destroyed });
}
export { createPersonalityBehaviourController };
