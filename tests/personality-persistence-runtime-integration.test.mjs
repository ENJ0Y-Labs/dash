import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { createPersonalityCoordinator } from "../src/scripts/personality/personality-coordinator.mjs";
import { createPersonalityBehaviourController } from "../src/scripts/personality/personality-behaviour-controller.mjs";

const require = createRequire(import.meta.url);
const { createPersonalityPersistence } = require("../electron/personality-persistence.cjs");
const defaults = Object.freeze({ energy: 80, hunger: 20, happiness: 70 });

test("coordinator changes autosave and a fresh runtime restores needs without restoring behaviour state", async () => {
  const userDataPath = await fs.mkdtemp(path.join(os.tmpdir(), "dash-runtime-persistence-"));
  const logger = { error() {} };
  let firstCoordinator;
  let restoredCoordinator;
  let behaviour;
  let unsubscribe;

  try {
    const firstPersistence = createPersonalityPersistence({
      userDataPath,
      defaultState: defaults,
      now: () => "2026-12-17T06:30:00.000Z",
      logger
    });
    const initial = await firstPersistence.load();
    assert.equal(initial.status, "missing");

    firstCoordinator = createPersonalityCoordinator({
      initialTimestamp: 10_000,
      initialActivity: "sleeping",
      initialState: initial.state
    });
    let latestSave = Promise.resolve(null);
    unsubscribe = firstCoordinator.subscribe((state) => {
      latestSave = firstPersistence.save(state);
    });

    assert.equal(firstCoordinator.applyAction({
      eventId: "runtime-persistence-pet-1",
      type: "successful-petting",
      timestamp: 10_000
    }), true);
    assert.deepEqual(await latestSave, { status: "saved", revision: 1 });
    unsubscribe();
    unsubscribe = null;
    firstCoordinator.destroy();
    firstCoordinator = null;
    assert.deepEqual(await firstPersistence.shutdown(), { status: "flushed", revision: 1 });

    const restartedPersistence = createPersonalityPersistence({
      userDataPath,
      defaultState: defaults,
      now: () => "2026-12-17T07:00:00.000Z",
      logger
    });
    const restored = await restartedPersistence.load();
    assert.equal(restored.status, "loaded");
    assert.deepEqual(restored.state, { energy: 80, hunger: 20, happiness: 75 });

    // Runtime time is new and starts at the new process's current active clock.
    restoredCoordinator = createPersonalityCoordinator({
      initialTimestamp: 50_000,
      initialActivity: "sleeping",
      initialState: restored.state
    });
    assert.equal(restoredCoordinator.getActivity(), "sleeping");

    let wakeRequests = 0;
    let animationState = "sleep";
    const animationController = {
      getCurrentState: () => animationState,
      isPlayingOneShot: () => false,
      playOnce: () => { wakeRequests += 1; return true; },
      requestState: (next) => { animationState = next; return true; }
    };
    const roamingController = {
      async start() { return true; },
      stop() {},
      pause() {},
      resume() {}
    };
    const timerScheduler = {
      setTimeout() { return 1; },
      clearTimeout() {}
    };
    behaviour = createPersonalityBehaviourController({
      coordinator: restoredCoordinator,
      animationController,
      roamingController,
      getTimestamp: () => 50_000,
      scheduler: timerScheduler,
      onError: (error) => { throw error; }
    });

    assert.equal(behaviour.start(), true);
    assert.equal(behaviour.getSleepOwnership(), null);
    assert.equal(wakeRequests, 0);
    assert.equal(animationState, "sleep");

    restoredCoordinator.advanceTo(110_000);
    assert.deepEqual(restoredCoordinator.getState(), {
      energy: 82,
      hunger: 20.5,
      happiness: 75
    });
    assert.equal(wakeRequests, 0);
    await restartedPersistence.shutdown();
  } finally {
    unsubscribe?.();
    behaviour?.destroy();
    firstCoordinator?.destroy();
    restoredCoordinator?.destroy();
    await fs.rm(userDataPath, { recursive: true, force: true });
  }
});
