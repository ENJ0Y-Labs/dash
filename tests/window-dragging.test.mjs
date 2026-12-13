import test from "node:test";
import assert from "node:assert/strict";
import { animationDefinitions } from "../src/scripts/animation/animation-definitions.mjs";
import { createAnimationController } from "../src/scripts/animation/animation-controller.mjs";
import { createCharacterInteractions } from "../src/scripts/animation/character-interactions.mjs";
import {
  MAX_MOVEMENT_DELTA,
  clampWindowPosition,
  isTrustedDashSender,
  isValidMovementRequest
} from "../electron/window-dragging.cjs";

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
  constructor() {
    this.listeners = new Map();
    this.classes = new Set();
    this.classList = {
      add: (name) => this.classes.add(name),
      remove: (name) => this.classes.delete(name)
    };
    this.capturedPointer = null;
  }
  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(listener);
  }
  removeEventListener(type, listener) {
    this.listeners.get(type)?.delete(listener);
  }
  setPointerCapture(pointerId) { this.capturedPointer = pointerId; }
  dispatch(type, event = {}) {
    const value = {
      pointerId: 1,
      button: 0,
      isPrimary: true,
      clientX: 0,
      clientY: 0,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() { this.propagationStopped = true; },
      ...event
    };
    for (const listener of this.listeners.get(type) || []) listener(value);
    return value;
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
  const movements = [];
  const desktopBridge = {
    moveWindowBy(deltaX, deltaY) {
      movements.push({ deltaX, deltaY });
      return true;
    }
  };
  const interactions = createCharacterInteractions({
    characterElement,
    keyboardTarget,
    documentRef,
    controller,
    desktopBridge
  });
  return {
    scheduler, frames, controller, characterElement, keyboardTarget,
    documentRef, movements, interactions
  };
}

function pointer(state, type, x, y, extra = {}) {
  return state.characterElement.dispatch(type, {
    pointerId: 1,
    clientX: x,
    clientY: y,
    ...extra
  });
}

test("drag does not start before the six CSS-pixel threshold", () => {
  const state = setup();
  pointer(state, "pointerdown", 10, 10);
  pointer(state, "pointermove", 14, 12);
  assert.equal(state.movements.length, 0);
  assert.equal(state.characterElement.classes.has("is-dragging"), false);
  assert.equal(state.controller.getCurrentState(), "sleep");
  state.interactions.destroy();
  state.controller.destroy();
});

test("drag starts when pointer movement reaches the threshold", () => {
  const state = setup();
  pointer(state, "pointerdown", 10, 10);
  pointer(state, "pointermove", 16, 10);
  assert.equal(state.characterElement.classes.has("is-dragging"), true);
  assert.deepEqual(state.movements, [{ deltaX: 6, deltaY: 0 }]);
  state.interactions.destroy();
  state.controller.destroy();
});

test("drag movement follows subsequent pointer movement with relative deltas", () => {
  const state = setup();
  pointer(state, "pointerdown", 10, 10);
  pointer(state, "pointermove", 16, 10);
  pointer(state, "pointermove", 26, 22);
  assert.deepEqual(state.movements, [
    { deltaX: 6, deltaY: 0 },
    { deltaX: 10, deltaY: 12 }
  ]);
  state.interactions.destroy();
  state.controller.destroy();
});

test("pointer release ends dragging and suppresses the generated click", () => {
  const state = setup();
  pointer(state, "pointerdown", 0, 0);
  pointer(state, "pointermove", 8, 0);
  pointer(state, "pointerup", 8, 0);
  assert.equal(state.characterElement.classes.has("is-dragging"), false);
  pointer(state, "pointermove", 20, 0);
  const click = state.characterElement.dispatch("click");
  assert.equal(click.defaultPrevented, true);
  assert.equal(state.controller.getCurrentState(), "sleep");
  assert.equal(state.movements.length, 1);
  state.interactions.destroy();
  state.controller.destroy();
});

test("pointer cancellation ends dragging and prevents a click action", () => {
  const state = setup();
  pointer(state, "pointerdown", 0, 0);
  pointer(state, "pointermove", 8, 0);
  pointer(state, "pointercancel", 8, 0);
  assert.equal(state.characterElement.classes.has("is-dragging"), false);
  state.characterElement.dispatch("click");
  assert.equal(state.controller.getCurrentState(), "sleep");
  state.interactions.destroy();
  state.controller.destroy();
});

test("lost pointer capture ends dragging and prevents a click action", () => {
  const state = setup();
  pointer(state, "pointerdown", 0, 0);
  pointer(state, "pointermove", 8, 0);
  pointer(state, "lostpointercapture", 8, 0);
  assert.equal(state.characterElement.classes.has("is-dragging"), false);
  state.characterElement.dispatch("click");
  assert.equal(state.controller.getCurrentState(), "sleep");
  state.interactions.destroy();
  state.controller.destroy();
});

test("a drag never triggers the sleeping-to-yawn click behaviour", () => {
  const state = setup();
  pointer(state, "pointerdown", 0, 0);
  pointer(state, "pointermove", 6, 0);
  pointer(state, "pointerup", 6, 0);
  state.characterElement.dispatch("click");
  assert.equal(state.controller.getCurrentState(), "sleep");
  state.interactions.destroy();
  state.controller.destroy();
});

test("an ordinary click below the threshold still wakes Dash", () => {
  const state = setup();
  pointer(state, "pointerdown", 0, 0);
  pointer(state, "pointermove", 3, 2);
  pointer(state, "pointerup", 3, 2);
  state.characterElement.dispatch("click");
  assert.equal(state.controller.getCurrentState(), "yawn");
  assert.equal(state.movements.length, 0);
  state.interactions.destroy();
  state.controller.destroy();
});

test("non-left and non-primary pointer presses do not initiate dragging", () => {
  const state = setup();
  pointer(state, "pointerdown", 0, 0, { button: 2 });
  pointer(state, "pointermove", 10, 0);
  pointer(state, "pointerdown", 0, 0, { button: 0, isPrimary: false });
  pointer(state, "pointermove", 10, 0);
  assert.equal(state.movements.length, 0);
  state.interactions.destroy();
  state.controller.destroy();
});

test("movement requests require finite, bounded deltas and no extra fields", () => {
  assert.equal(MAX_MOVEMENT_DELTA, 200);
  assert.equal(isValidMovementRequest({ deltaX: 200, deltaY: -200 }), true);
  for (const request of [
    null,
    [],
    { deltaX: "1", deltaY: 0 },
    { deltaX: NaN, deltaY: 0 },
    { deltaX: Infinity, deltaY: 0 },
    { deltaX: 201, deltaY: 0 },
    { deltaX: 0, deltaY: -201 },
    { deltaX: 0, deltaY: 0, command: "anything" }
  ]) assert.equal(isValidMovementRequest(request), false);
});

test("window position is clamped inside the display work area", () => {
  const workArea = { x: 0, y: 40, width: 1920, height: 1040 };
  assert.deepEqual(
    clampWindowPosition({ x: -500, y: -500, width: 240, height: 260 }, workArea),
    { x: 0, y: 40 }
  );
  assert.deepEqual(
    clampWindowPosition({ x: 1900, y: 1100, width: 240, height: 260 }, workArea),
    { x: 1680, y: 820 }
  );
});

test("clamping handles a work area smaller than the window without negative bounds", () => {
  assert.deepEqual(
    clampWindowPosition(
      { x: 30, y: 30, width: 240, height: 260 },
      { x: 10, y: 20, width: 100, height: 120 }
    ),
    { x: 10, y: 20 }
  );
});

test("invalid IPC senders are rejected", () => {
  const mainFrame = { url: "app://dash/index.html" };
  const webContents = { mainFrame };
  const mainWindow = { webContents, isDestroyed: () => false };
  assert.equal(isTrustedDashSender({ sender: webContents, senderFrame: mainFrame }, mainWindow), true);
  assert.equal(isTrustedDashSender({ sender: {}, senderFrame: mainFrame }, mainWindow), false);
  assert.equal(isTrustedDashSender({ sender: webContents, senderFrame: { url: "app://dash/index.html" } }, mainWindow), false);
  assert.equal(isTrustedDashSender({ sender: webContents, senderFrame: { url: "https://example.com/" } }, mainWindow), false);
  assert.equal(isTrustedDashSender({ sender: webContents, senderFrame: { url: "app://dash:1234/index.html" } }, mainWindow), false);
  assert.equal(isTrustedDashSender({ sender: webContents, senderFrame: { url: "app://dash/other.html" } }, mainWindow), false);
  assert.equal(isTrustedDashSender({ sender: webContents, senderFrame: mainFrame }, { ...mainWindow, isDestroyed: () => true }), false);
});
