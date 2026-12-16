import test from "node:test";
import assert from "node:assert/strict";
import { createCharacterRoamingController } from "../src/scripts/roaming/roaming-controller.mjs";

function createHarness(initialDirection = 1) {
  const style = new Map();
  const calls = [];
  const bridge = {
    startRoaming: (direction) => { calls.push(["start", direction]); return Promise.resolve(true); },
    setRoamingDirection: (direction) => calls.push(["direction", direction]),
    stopRoaming: () => calls.push(["stop"]),
    pauseRoaming: () => { calls.push(["pause"]); return true; },
    resumeRoaming: () => { calls.push(["resume"]); return true; }
  };
  const controller = createCharacterRoamingController({
    characterElement: { style: { setProperty: (key, value) => style.set(key, value) } },
    desktopBridge: bridge,
    initialDirection
  });
  return { controller, calls, style };
}

test("roaming starts in its configured direction and updates the character facing", async () => {
  const harness = createHarness(1);
  assert.equal(await harness.controller.start(), true);
  assert.equal(harness.style.get("--dash-facing-scale"), "1");
  assert.deepEqual(harness.calls, [["start", 1]]);
  assert.equal(harness.controller.start(), false);
});

test("reverse direction flips Dash and updates the main-process controller", async () => {
  const harness = createHarness(1);
  await harness.controller.start();
  assert.equal(harness.controller.reverse(), -1);
  assert.equal(harness.style.get("--dash-facing-scale"), "-1");
  assert.deepEqual(harness.calls, [["start", 1], ["direction", -1]]);
});

test("pause, resume and stop preserve a single started roaming session", async () => {
  const harness = createHarness();
  await harness.controller.start();
  assert.equal(harness.controller.pause(), true);
  assert.equal(harness.controller.resume(), true);
  assert.equal(harness.controller.stop(), true);
  assert.equal(harness.controller.isStarted(), false);
  assert.deepEqual(harness.calls, [["start", 1], ["pause"], ["resume"], ["stop"]]);
});

test("reverse is unavailable until roaming has started", () => {
  const harness = createHarness();
  assert.equal(harness.controller.reverse(), false);
  assert.deepEqual(harness.calls, []);
});
