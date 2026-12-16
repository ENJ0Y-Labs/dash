import test from "node:test";
import assert from "node:assert/strict";
import { animationDefinitions } from "../src/scripts/animation/animation-definitions.mjs";
import { createAnimationController } from "../src/scripts/animation/animation-controller.mjs";
import { createPersonalityCoordinator } from "../src/scripts/personality/personality-coordinator.mjs";
import { createPersonalityBehaviourController } from "../src/scripts/personality/personality-behaviour-controller.mjs";
import { getPersonalityActivityForAnimationState } from "../src/scripts/animation/personality-activity.mjs";

function fakeTimers() {
  let nextId = 1;
  const jobs = new Map();
  return {
    jobs,
    setTimeout(callback, delay) { const id = nextId++; jobs.set(id, { callback, delay }); return id; },
    clearTimeout(id) { jobs.delete(id); },
    runNext() {
      const entry = jobs.entries().next().value;
      assert.ok(entry, "expected a scheduled timer");
      jobs.delete(entry[0]);
      entry[1].callback();
      return entry[1].delay;
    }
  };
}
const flush = async () => { await Promise.resolve(); await Promise.resolve(); };

test("coordinator, production animation controller and behaviour controller coordinate wake, autonomous walk, power pause and teardown", async () => {
  let activeTimestamp = 0;
  const animationTimers = fakeTimers();
  const behaviourTimers = fakeTimers();
  const coordinator = createPersonalityCoordinator({ initialTimestamp: 0, initialActivity: "sleeping" });
  const roamingCalls = [];
  let roamingStarted = false;
  const roaming = {
    async start() { roamingCalls.push("start"); roamingStarted = true; return true; },
    pause(reason) { roamingCalls.push(["pause", reason]); return true; },
    resume(reason) { roamingCalls.push(["resume", reason]); return true; },
    stop() { roamingCalls.push("stop"); roamingStarted = false; return true; },
    isStarted() { return roamingStarted; }
  };
  let behaviour;
  const animation = createAnimationController({
    definitions: animationDefinitions,
    initialState: "sleep",
    scheduler: animationTimers,
    onFrame() {},
    onStateChange: state => {
      const activity = getPersonalityActivityForAnimationState(state);
      if (activity !== null && activity !== coordinator.getActivity()) coordinator.setActivity(activity, activeTimestamp);
      behaviour?.handleAnimationStateChange(state);
    }
  });
  behaviour = createPersonalityBehaviourController({
    coordinator,
    animationController: animation,
    roamingController: roaming,
    getTimestamp: () => activeTimestamp,
    scheduler: behaviourTimers
  });

  assert.equal(behaviour.start(), true);
  assert.equal(behaviour.getSleepOwnership(), null);
  assert.equal(behaviour.requestManualWake(), true);
  assert.equal(animation.getCurrentState(), "yawn");
  for (let i = 0; i < animationDefinitions.yawn.frames.length + animationDefinitions.wakeStretch.frames.length; i += 1) {
    animationTimers.runNext();
  }
  assert.equal(animation.getCurrentState(), "idle");
  assert.equal(coordinator.getActivity(), "awake");

  activeTimestamp = 120_000;
  behaviourTimers.runNext();
  activeTimestamp = 180_000;
  behaviourTimers.runNext();
  assert.equal(animation.getCurrentState(), "walk");
  await flush();
  assert.equal(roamingStarted, true);
  assert.ok(roamingCalls.includes("start"));

  assert.equal(behaviour.suspend(), true);
  assert.ok(roamingCalls.some(call => Array.isArray(call) && call[0] === "pause" && call[1] === "animation"));
  assert.equal(behaviourTimers.jobs.size, 0);
  assert.equal(behaviour.resume(), true);
  assert.ok(roamingCalls.some(call => Array.isArray(call) && call[0] === "resume"));
  behaviour.destroy();
  behaviour.destroy();
  animation.destroy();
  coordinator.destroy();
  assert.equal(behaviourTimers.jobs.size, 0);
  assert.equal(animationTimers.jobs.size, 0);
  assert.equal(behaviour.isDestroyed(), true);
});
