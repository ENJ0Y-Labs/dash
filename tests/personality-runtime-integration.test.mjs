import test from "node:test";
import assert from "node:assert/strict";
import { createPersonalityCoordinator } from "../src/scripts/personality/personality-coordinator.mjs";
import { createPersonalityScheduler } from "../src/scripts/personality/personality-scheduler.mjs";
import { createPersonalityView } from "../src/scripts/personality/personality-view.mjs";
import { getPersonalityActivityForAnimationState } from "../src/scripts/animation/personality-activity.mjs";

function createFakeTimers() {
  let nextId = 1;
  const jobs = new Map();

  return {
    jobs,
    schedule(callback, delay) {
      const id = nextId++;
      jobs.set(id, { callback, delay });
      return id;
    },
    cancel(id) {
      jobs.delete(id);
    },
    tick() {
      assert.equal(jobs.size, 1, "exactly one scheduler timer should be active");
      const job = jobs.values().next().value;
      job.callback();
    }
  };
}

function createDocumentFixture() {
  function element() {
    return {
      textContent: "",
      value: 0,
      attributes: new Map(),
      setAttribute(name, value) { this.attributes.set(name, String(value)); },
      removeAttribute(name) { this.attributes.delete(name); }
    };
  }

  const controls = new Map();
  for (const attribute of ["energy", "hunger", "happiness"]) {
    controls.set(`[data-personality-value="${attribute}"]`, element());
    controls.set(`[data-personality-meter="${attribute}"]`, element());
  }

  const root = { querySelector: (selector) => controls.get(selector) ?? null };
  return {
    controls,
    querySelector: (selector) => selector === "#personality-status" ? root : null
  };
}

function readDisplayedState(documentRef) {
  return Object.fromEntries(["energy", "hunger", "happiness"].map((attribute) => [
    attribute,
    Number(documentRef.controls.get(`[data-personality-value="${attribute}"]`).textContent)
  ]));
}

function assertViewMatchesCoordinator(documentRef, coordinator) {
  const state = coordinator.getState();
  const roundedState = Object.fromEntries(
    ["energy", "hunger", "happiness"].map((attribute) => [attribute, Math.round(state[attribute])])
  );
  assert.deepEqual(readDisplayedState(documentRef), roundedState);
  for (const attribute of ["energy", "hunger", "happiness"]) {
    const meter = documentRef.controls.get(`[data-personality-meter="${attribute}"]`);
    assert.equal(meter.value, roundedState[attribute]);
  }
}

function synchronizeAnimationActivity(coordinator, animationState, timestamp) {
  const activity = getPersonalityActivityForAnimationState(animationState);
  if (activity === null || activity === coordinator.getActivity()) return false;
  coordinator.setActivity(activity, timestamp);
  return true;
}

function createRuntime(initialActivity) {
  const timers = createFakeTimers();
  const documentRef = createDocumentFixture();
  let timestamp = 0;
  const coordinator = createPersonalityCoordinator({
    initialTimestamp: timestamp,
    initialActivity
  });
  const view = createPersonalityView({ coordinator, documentRef });
  const scheduler = createPersonalityScheduler({
    coordinator,
    getTimestamp: () => timestamp,
    schedule: timers.schedule,
    cancel: timers.cancel
  });

  return {
    timers,
    documentRef,
    coordinator,
    view,
    scheduler,
    setTimestamp(value) { timestamp = value; },
    synchronize: (animationState, at) => synchronizeAnimationActivity(coordinator, animationState, at)
  };
}

test("scheduler ticks advance the coordinator and update the real personality view", () => {
  const runtime = createRuntime("awake");

  assertViewMatchesCoordinator(runtime.documentRef, runtime.coordinator);
  assert.deepEqual(runtime.coordinator.getState(), {
    energy: 80,
    hunger: 20,
    happiness: 70
  });

  assert.equal(runtime.scheduler.start(), true);
  assert.equal(runtime.timers.jobs.size, 1);
  assert.equal([...runtime.timers.jobs.values()][0].delay, 60_000);

  runtime.setTimestamp(60_000);
  runtime.timers.tick();

  assert.deepEqual(runtime.coordinator.getState(), {
    energy: 79,
    hunger: 20.5,
    happiness: 70
  });
  assertViewMatchesCoordinator(runtime.documentRef, runtime.coordinator);

  runtime.view.destroy();
  runtime.scheduler.destroy();
  runtime.coordinator.destroy();
});

test("sleeping-to-awake transition accrues elapsed time as sleeping before awake ticks", () => {
  const runtime = createRuntime("sleeping");
  runtime.scheduler.start();

  assert.equal(runtime.synchronize("yawn", 60_000), false);
  assert.equal(runtime.synchronize("wakeStretch", 120_000), false);
  assert.equal(runtime.synchronize("idle", 180_000), true);
  assert.equal(runtime.coordinator.getActivity(), "awake");
  assert.deepEqual(runtime.coordinator.getState(), {
    energy: 86,
    hunger: 21.5,
    happiness: 70
  });
  assertViewMatchesCoordinator(runtime.documentRef, runtime.coordinator);

  runtime.setTimestamp(240_000);
  runtime.timers.tick();
  assert.deepEqual(runtime.coordinator.getState(), {
    energy: 85,
    hunger: 22,
    happiness: 70
  });
  assertViewMatchesCoordinator(runtime.documentRef, runtime.coordinator);

  runtime.view.destroy();
  runtime.scheduler.destroy();
  runtime.coordinator.destroy();
});

test("awake-to-sleeping transition accrues elapsed time as awake before sleeping ticks", () => {
  const runtime = createRuntime("awake");
  runtime.scheduler.start();

  assert.equal(runtime.synchronize("stretch", 60_000), false);
  assert.equal(runtime.synchronize("sleepStretch", 90_000), false);
  assert.equal(runtime.synchronize("sleep", 120_000), true);
  assert.equal(runtime.coordinator.getActivity(), "sleeping");
  assert.deepEqual(runtime.coordinator.getState(), {
    energy: 78,
    hunger: 21,
    happiness: 70
  });
  assertViewMatchesCoordinator(runtime.documentRef, runtime.coordinator);

  runtime.setTimestamp(180_000);
  runtime.timers.tick();
  assert.deepEqual(runtime.coordinator.getState(), {
    energy: 80,
    hunger: 21.5,
    happiness: 70
  });
  assertViewMatchesCoordinator(runtime.documentRef, runtime.coordinator);

  runtime.view.destroy();
  runtime.scheduler.destroy();
  runtime.coordinator.destroy();
});

test("teardown cancels scheduled work, unsubscribes the view, and ignores late callbacks", () => {
  const runtime = createRuntime("awake");
  runtime.scheduler.start();
  const staleTimerCallback = [...runtime.timers.jobs.values()][0].callback;

  runtime.view.destroy();
  runtime.scheduler.destroy();
  assert.equal(runtime.timers.jobs.size, 0);

  runtime.setTimestamp(60_000);
  staleTimerCallback();
  runtime.coordinator.advanceTo(60_000);

  assert.deepEqual(runtime.coordinator.getState(), {
    energy: 79,
    hunger: 20.5,
    happiness: 70
  });
  assert.deepEqual(readDisplayedState(runtime.documentRef), {
    energy: 80,
    hunger: 20,
    happiness: 70
  });
  assert.equal(runtime.timers.jobs.size, 0);

  runtime.coordinator.destroy();
});
