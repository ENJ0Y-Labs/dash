import test from "node:test";
import assert from "node:assert/strict";
import { createPersonalityCoordinator } from "../src/scripts/personality/personality-coordinator.mjs";
import { getPersonalityActivityForAnimationState } from "../src/scripts/animation/personality-activity.mjs";

function synchronize(coordinator, animationState, timestamp) {
  const activity = getPersonalityActivityForAnimationState(animationState);
  if (activity === null || activity === coordinator.getActivity()) return false;
  coordinator.setActivity(activity, timestamp);
  return true;
}

test("only stable sleep, idle, and walk animation states change personality activity", () => {
  const coordinator = createPersonalityCoordinator({ initialTimestamp: 0, initialActivity: "sleeping" });
  assert.equal(synchronize(coordinator, "yawn", 60_000), false);
  assert.equal(synchronize(coordinator, "wakeStretch", 60_000), false);
  assert.equal(synchronize(coordinator, "sleepStretch", 60_000), false);
  assert.equal(synchronize(coordinator, "stretch", 60_000), false);
  assert.equal(synchronize(coordinator, "hover", 60_000), false);
  assert.equal(synchronize(coordinator, "drag", 60_000), false);
  assert.equal(synchronize(coordinator, "offscreen", 60_000), false);
  assert.equal(coordinator.getActivity(), "sleeping");
  assert.equal(synchronize(coordinator, "idle", 60_000), true);
  assert.equal(coordinator.getActivity(), "awake");
  assert.equal(synchronize(coordinator, "walk", 120_000), false);
  assert.equal(coordinator.getActivity(), "awake");
  assert.equal(synchronize(coordinator, "sleep", 180_000), true);
  assert.equal(coordinator.getActivity(), "sleeping");
  coordinator.destroy();
});

test("intermediate transitions retain the prior activity and elapsed time uses it", () => {
  const coordinator = createPersonalityCoordinator({ initialTimestamp: 0, initialActivity: "sleeping" });
  synchronize(coordinator, "yawn", 60_000);
  synchronize(coordinator, "wakeStretch", 120_000);
  synchronize(coordinator, "idle", 180_000);
  assert.deepEqual(coordinator.getState(), { energy: 86, hunger: 21.5, happiness: 70 });
  synchronize(coordinator, "sleepStretch", 240_000);
  synchronize(coordinator, "sleep", 300_000);
  assert.deepEqual(coordinator.getState(), { energy: 84, hunger: 22.5, happiness: 70 });
  assert.equal(coordinator.getActivity(), "sleeping");
  coordinator.destroy();
});
