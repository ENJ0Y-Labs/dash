import test from "node:test";
import assert from "node:assert/strict";
import { animationDefinitions } from "../src/scripts/animation/animation-definitions.mjs";
import { createAnimationController } from "../src/scripts/animation/animation-controller.mjs";
import { createCharacterInteractions } from "../src/scripts/animation/character-interactions.mjs";

class FakeScheduler {
  constructor() { this.nextId = 1; this.jobs = new Map(); }
  setTimeout(callback, delay) {
    const id = this.nextId++;
    this.jobs.set(id, { callback, delay });
    return id;
  }
  clearTimeout(id) { this.jobs.delete(id); }
  runNext() {
    const next = this.jobs.entries().next().value;
    assert.ok(next, "expected a scheduled animation frame");
    const [id, job] = next;
    this.jobs.delete(id);
    job.callback();
  }
}

class FakeEventTarget {
  constructor() { this.listeners = new Map(); }
  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(listener);
  }
  removeEventListener(type, listener) {
    this.listeners.get(type)?.delete(listener);
  }
  dispatch(type, event = {}) {
    for (const listener of this.listeners.get(type) || []) listener(event);
  }
  listenerCount(type) { return this.listeners.get(type)?.size || 0; }
}

function setup() {
  const scheduler = new FakeScheduler();
  const frames = [];
  const controller = createAnimationController({
    definitions: animationDefinitions,
    scheduler,
    onFrame: (frame, state) => frames.push({ frame, state })
  });
  const characterElement = new FakeEventTarget();
  const keyboardTarget = new FakeEventTarget();
  const documentRef = { activeElement: null };
  const interactions = createCharacterInteractions({
    characterElement,
    keyboardTarget,
    documentRef,
    controller
  });
  return {
    scheduler,
    frames,
    controller,
    characterElement,
    keyboardTarget,
    documentRef,
    interactions
  };
}

function press(keyboardTarget, key, options = {}) {
  keyboardTarget.dispatch("keydown", { key, repeat: false, ...options });
}

function finishOneShot(scheduler, frameCount) {
  for (let index = 0; index < frameCount; index += 1) scheduler.runNext();
}

test("clicking Dash while sleeping triggers yawn", () => {
  const state = setup();
  assert.equal(state.controller.getCurrentState(), "sleep");
  state.characterElement.dispatch("click");
  assert.equal(state.controller.getCurrentState(), "yawn");
  state.interactions.destroy();
  state.controller.destroy();
});

test("clicking Dash while awake does not restart yawn", () => {
  const state = setup();
  state.characterElement.dispatch("click");
  assert.equal(state.controller.getCurrentState(), "yawn");
  finishOneShot(state.scheduler, animationDefinitions.yawn.frames.length);
  assert.equal(state.controller.getCurrentState(), "idle");
  const frameCount = state.frames.length;
  state.characterElement.dispatch("click");
  assert.equal(state.controller.getCurrentState(), "idle");
  assert.equal(state.frames.length, frameCount);
  state.interactions.destroy();
  state.controller.destroy();
});

test("pressing Y triggers yawn once", () => {
  const state = setup();
  press(state.keyboardTarget, "Y");
  assert.equal(state.controller.getCurrentState(), "yawn");
  state.interactions.destroy();
  state.controller.destroy();
});

test("pressing S triggers stretch once", () => {
  const state = setup();
  press(state.keyboardTarget, "s");
  assert.equal(state.controller.getCurrentState(), "stretch");
  state.interactions.destroy();
  state.controller.destroy();
});

test("pressing Z enters the looping sleep state", () => {
  const state = setup();
  state.controller.requestState("idle");
  press(state.keyboardTarget, "z");
  assert.equal(state.controller.getCurrentState(), "sleep");
  assert.equal(state.scheduler.jobs.size, 1);
  state.interactions.destroy();
  state.controller.destroy();
});

test("keyboard shortcuts are ignored while typing in editable elements", () => {
  const state = setup();
  for (const tagName of ["INPUT", "TEXTAREA", "SELECT"]) {
    press(state.keyboardTarget, "y", { target: { tagName } });
    assert.equal(state.controller.getCurrentState(), "sleep");
  }
  press(state.keyboardTarget, "s", { target: { isContentEditable: true } });
  assert.equal(state.controller.getCurrentState(), "sleep");
  state.documentRef.activeElement = { tagName: "INPUT" };
  press(state.keyboardTarget, "y", { target: { tagName: "BODY" } });
  assert.equal(state.controller.getCurrentState(), "sleep");
  state.interactions.destroy();
  state.controller.destroy();
});

test("key auto-repeat does not trigger a duplicate animation", () => {
  const state = setup();
  press(state.keyboardTarget, "y");
  const frameCount = state.frames.length;
  press(state.keyboardTarget, "y", { repeat: true });
  assert.equal(state.controller.getCurrentState(), "yawn");
  assert.equal(state.frames.length, frameCount);
  state.interactions.destroy();
  state.controller.destroy();
});

test("yawn and stretch each return to idle after their final frame", () => {
  const yawn = setup();
  press(yawn.keyboardTarget, "y");
  finishOneShot(yawn.scheduler, animationDefinitions.yawn.frames.length);
  assert.equal(yawn.controller.getCurrentState(), "idle");
  yawn.interactions.destroy();
  yawn.controller.destroy();

  const stretch = setup();
  press(stretch.keyboardTarget, "s");
  finishOneShot(stretch.scheduler, animationDefinitions.stretch.frames.length);
  assert.equal(stretch.controller.getCurrentState(), "idle");
  stretch.interactions.destroy();
  stretch.controller.destroy();
});

test("one-shot animations cannot overlap", () => {
  const state = setup();
  press(state.keyboardTarget, "y");
  const frameCount = state.frames.length;
  press(state.keyboardTarget, "s");
  state.characterElement.dispatch("click");
  press(state.keyboardTarget, "z");
  assert.equal(state.controller.getCurrentState(), "yawn");
  assert.equal(state.frames.length, frameCount);
  state.interactions.destroy();
  state.controller.destroy();
});

test("Dash still starts in the existing looping sleep state", () => {
  const state = setup();
  assert.equal(state.controller.getCurrentState(), "sleep");
  assert.equal(state.frames[0].state, "sleep");
  assert.equal(state.frames[0].frame, animationDefinitions.sleep.frames[0]);
  assert.equal(state.scheduler.jobs.size, 1);
  state.interactions.destroy();
  state.controller.destroy();
});

test("interaction listeners are removed when the page is destroyed", () => {
  const state = setup();
  assert.equal(state.characterElement.listenerCount("click"), 1);
  assert.equal(state.keyboardTarget.listenerCount("keydown"), 1);
  state.interactions.destroy();
  state.interactions.destroy();
  assert.equal(state.characterElement.listenerCount("click"), 0);
  assert.equal(state.keyboardTarget.listenerCount("keydown"), 0);
  state.controller.destroy();
});
