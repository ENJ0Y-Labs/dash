import test from "node:test";
import assert from "node:assert/strict";
import { SLEEPING_IMAGE, animationDefinitions } from "../src/scripts/animation/animation-definitions.mjs";
import { createAnimationController } from "../src/scripts/animation/animation-controller.mjs";
import { createCharacterRenderer, DEFAULT_FALLBACK } from "../src/scripts/animation/character-renderer.mjs";

class FakeScheduler {
  constructor() {
    this.nextId = 1;
    this.jobs = new Map();
    this.cleared = [];
  }

  setTimeout(callback, delay) {
    const id = this.nextId++;
    this.jobs.set(id, { callback, delay });
    return id;
  }

  clearTimeout(id) {
    this.cleared.push(id);
    this.jobs.delete(id);
  }

  runNext() {
    const next = this.jobs.entries().next().value;
    assert.ok(next, "expected a scheduled timer");
    const [id, job] = next;
    this.jobs.delete(id);
    job.callback();
  }

  get activeCount() {
    return this.jobs.size;
  }

  getNextCallback() {
    const next = this.jobs.values().next().value;
    assert.ok(next, "expected a scheduled timer");
    return next.callback;
  }
}

function makeDefinitions(overrides = {}) {
  return {
    sleep: { type: "persistent", frames: ["sleep.png"], frameDurationMs: 0, loop: false },
    idle: { type: "persistent", frames: ["idle-1.png", "idle-2.png"], frameDurationMs: 10, loop: true },
    yawn: { type: "one-shot", frames: ["yawn-1.png", "yawn-2.png"], frameDurationMs: 10, loop: false, nextState: "idle" },
    stretch: { type: "one-shot", frames: ["stretch-1.png", "stretch-2.png"], frameDurationMs: 10, loop: false, nextState: "idle" },
    ...overrides
  };
}

function makeController({ definitions = makeDefinitions(), scheduler = new FakeScheduler(), frames = [] } = {}) {
  const controller = createAnimationController({
    definitions,
    scheduler,
    onFrame: (frame, state) => frames.push({ frame, state })
  });
  return { controller, scheduler, frames };
}

test("production definitions load as ES modules and reference only existing sleeping artwork", () => {
  assert.equal(SLEEPING_IMAGE, "./assets/dash/sleeping.png");
  assert.deepEqual(animationDefinitions.sleep.frames, [SLEEPING_IMAGE]);
  assert.deepEqual(animationDefinitions.idle.frames, []);
  assert.deepEqual(animationDefinitions.yawn.frames, []);
  assert.deepEqual(animationDefinitions.stretch.frames, []);
});

test("initial state is sleep and displays its first frame", () => {
  const { controller, frames } = makeController();
  assert.equal(controller.getCurrentState(), "sleep");
  assert.deepEqual(frames, [{ frame: "sleep.png", state: "sleep" }]);
});

test("sleep and idle are switchable persistent states", () => {
  const { controller, scheduler } = makeController();
  assert.equal(controller.requestState("idle"), true);
  assert.equal(controller.getCurrentState(), "idle");
  assert.equal(scheduler.activeCount, 1);
  assert.equal(controller.requestState("sleep"), true);
  assert.equal(controller.getCurrentState(), "sleep");
  assert.equal(scheduler.activeCount, 0);
});

test("idle animation advances and loops", () => {
  const { controller, scheduler, frames } = makeController();
  controller.requestState("idle");
  scheduler.runNext();
  scheduler.runNext();
  assert.deepEqual(frames.slice(-3).map((item) => item.frame), ["idle-1.png", "idle-2.png", "idle-1.png"]);
  assert.equal(scheduler.activeCount, 1);
});

test("yawn completes once and returns to idle", () => {
  const { controller, scheduler, frames } = makeController();
  assert.equal(controller.playOnce("yawn"), true);
  assert.equal(controller.getCurrentState(), "yawn");
  scheduler.runNext();
  assert.equal(controller.getCurrentState(), "yawn");
  scheduler.runNext();
  assert.equal(controller.getCurrentState(), "idle");
  assert.equal(frames.at(-1).frame, "idle-1.png");
  assert.equal(scheduler.activeCount, 1);
});

test("stretch completes once and returns to idle", () => {
  const { controller, scheduler, frames } = makeController();
  assert.equal(controller.playOnce("stretch"), true);
  scheduler.runNext();
  scheduler.runNext();
  assert.equal(controller.getCurrentState(), "idle");
  assert.equal(frames.at(-1).frame, "idle-1.png");
});

test("a competing one-shot request is rejected without being queued", () => {
  const { controller, scheduler } = makeController();
  assert.equal(controller.playOnce("yawn"), true);
  assert.equal(controller.playOnce("stretch"), false);
  assert.equal(controller.getCurrentState(), "yawn");
  scheduler.runNext();
  scheduler.runNext();
  assert.equal(controller.getCurrentState(), "idle");
});

test("ordinary state changes are rejected during a one-shot", () => {
  const { controller } = makeController();
  controller.playOnce("yawn");
  assert.equal(controller.requestState("sleep"), false);
  assert.equal(controller.requestState("idle"), false);
  assert.equal(controller.getCurrentState(), "yawn");
});

test("missing animation frames are unavailable to the controller", () => {
  const definitions = makeDefinitions({
    idle: { type: "persistent", frames: [], frameDurationMs: 10, loop: true },
    yawn: { type: "one-shot", frames: [], frameDurationMs: 10, loop: false, nextState: "idle" }
  });
  const { controller, scheduler } = makeController({ definitions });
  assert.equal(controller.requestState("idle"), false);
  assert.equal(controller.playOnce("yawn"), false);
  assert.equal(controller.getCurrentState(), "sleep");
  assert.equal(scheduler.activeCount, 0);
});

test("invalid states are rejected", () => {
  const { controller } = makeController();
  assert.equal(controller.requestState("walk"), false);
  assert.equal(controller.playOnce("sleep"), false);
  assert.equal(controller.getCurrentState(), "sleep");
});

test("only one playback timer is active when playback changes", () => {
  const { controller, scheduler } = makeController();
  controller.requestState("idle");
  assert.equal(scheduler.activeCount, 1);
  controller.playOnce("yawn");
  assert.equal(scheduler.activeCount, 1);
  controller.destroy();
  assert.equal(scheduler.activeCount, 0);
});

test("cancelled callbacks from older playback cannot overwrite newer frames", () => {
  const { controller, scheduler, frames } = makeController();
  controller.requestState("idle");
  const staleCallback = scheduler.getNextCallback();
  controller.requestState("sleep");
  const frameCount = frames.length;
  staleCallback();
  assert.equal(controller.getCurrentState(), "sleep");
  assert.equal(frames.length, frameCount);
  assert.equal(scheduler.activeCount, 0);
});

test("destroy clears timers and prevents further playback", () => {
  const { controller, scheduler, frames } = makeController();
  controller.requestState("idle");
  const staleCallback = scheduler.getNextCallback();
  controller.destroy();
  assert.equal(scheduler.activeCount, 0);
  const frameCount = frames.length;
  staleCallback();
  assert.equal(frames.length, frameCount);
  assert.equal(controller.requestState("sleep"), false);
  assert.equal(controller.playOnce("yawn"), false);
  assert.equal(scheduler.activeCount, 0);
});

test("renderer falls back to sleeping image for missing and failed frames", () => {
  const image = {
    attributes: {},
    hidden: false,
    onerror: null,
    onload: null,
    setAttribute(name, value) { this.attributes[name] = value; },
    removeAttribute(name) { delete this.attributes[name]; }
  };
  const renderer = createCharacterRenderer(image);
  renderer.showFrame(null);
  assert.equal(image.attributes.src, DEFAULT_FALLBACK);
  renderer.showFrame("./assets/dash/yawning/not-yet-created.png");
  assert.equal(image.attributes.src, "./assets/dash/yawning/not-yet-created.png");
  image.onerror();
  assert.equal(image.attributes.src, DEFAULT_FALLBACK);
  image.onerror();
  assert.equal(image.attributes.src, undefined);
  assert.equal(image.hidden, true);
  renderer.showFrame("./assets/dash/sleeping.png");
  assert.equal(image.hidden, false);
  renderer.destroy();
  assert.equal(image.onerror, null);
  assert.equal(image.onload, null);
});

test("renderer uses fallback for invalid paths", () => {
  const image = {
    attributes: {},
    hidden: false,
    setAttribute(name, value) { this.attributes[name] = value; },
    removeAttribute(name) { delete this.attributes[name]; }
  };
  const renderer = createCharacterRenderer(image);
  renderer.showFrame("");
  assert.equal(image.attributes.src, DEFAULT_FALLBACK);
});
