import test from "node:test";
import assert from "node:assert/strict";
import {
  clampWindowPosition,
  createWindowDragController,
  isTrustedDashSender
} from "../electron/window-dragging.cjs";
import { createCharacterInteractions } from "../src/scripts/animation/character-interactions.mjs";

function createDragHarness({ scaleFactor = 1, workArea = { x: 0, y: 0, width: 1920, height: 1080 } } = {}) {
  let cursorPhysical = { x: 500 * scaleFactor, y: 400 * scaleFactor };
  let position = [100, 100];
  const initialSize = { width: 240, height: 260 };
  const applied = [];
  const controller = createWindowDragController({
    getCursorScreenPoint: () => ({
      x: cursorPhysical.x / scaleFactor,
      y: cursorPhysical.y / scaleFactor
    }),
    getWindowPosition: () => [...position],
    setWindowPosition: (x, y) => {
      position = [x, y];
      applied.push({ x, y });
    },
    getDisplayNearestPoint: () => ({ workArea }),
    width: initialSize.width,
    height: initialSize.height
  });
  return {
    controller,
    applied,
    initialSize,
    get position() { return [...position]; },
    setCursorDip(x, y) { cursorPhysical = { x: x * scaleFactor, y: y * scaleFactor }; }
  };
}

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

test("clamping handles a work area smaller than the fixed window", () => {
  assert.deepEqual(
    clampWindowPosition(
      { x: 30, y: 30, width: 240, height: 260 },
      { x: 10, y: 20, width: 100, height: 120 }
    ),
    { x: 10, y: 20 }
  );
});

test("absolute cursor position preserves the fixed cursor-to-window offset", () => {
  const drag = createDragHarness();
  assert.equal(drag.controller.begin(), true);
  drag.setCursorDip(512, 417);
  assert.equal(drag.controller.move(), true);
  assert.deepEqual(drag.position, [112, 117]);
  assert.deepEqual(drag.applied, [{ x: 112, y: 117 }]);
  drag.controller.end();
});

test("a stationary cursor produces no repeated window movement", () => {
  const drag = createDragHarness();
  drag.controller.begin();
  drag.setCursorDip(510, 405);
  assert.equal(drag.controller.move(), true);
  const stablePosition = drag.position;
  assert.equal(drag.controller.move(), false);
  assert.equal(drag.controller.move(), false);
  assert.deepEqual(drag.position, stablePosition);
  assert.equal(drag.applied.length, 1);
});

test("DIP movement is stable at 100%, 125%, and 150% scaling", () => {
  for (const scaleFactor of [1, 1.25, 1.5]) {
    const drag = createDragHarness({ scaleFactor });
    drag.controller.begin();
    drag.setCursorDip(516.25, 408.75);
    drag.controller.move();
    const first = drag.position;
    drag.setCursorDip(516.25, 408.75);
    assert.equal(drag.controller.move(), false);
    assert.deepEqual(drag.position, first);
    assert.equal(drag.position[0], 116);
    assert.equal(drag.position[1], 109);
  }
});

test("repeated movement never changes the authoritative window dimensions", () => {
  const drag = createDragHarness();
  drag.controller.begin();
  for (let step = 1; step <= 100; step += 1) {
    drag.setCursorDip(500 + step * 2, 400 + step);
    drag.controller.move();
  }
  assert.deepEqual(drag.initialSize, { width: 240, height: 260 });
  assert.ok(drag.applied.length > 0);
  assert.ok(drag.applied.every((entry) => Object.keys(entry).sort().join(",") === "x,y"));
});

test("screen-edge clamping uses the fixed window dimensions", () => {
  const drag = createDragHarness({
    workArea: { x: 0, y: 40, width: 1920, height: 1040 }
  });
  drag.controller.begin();
  drag.setCursorDip(3000, 3000);
  drag.controller.move();
  assert.deepEqual(drag.position, [1680, 820]);
});

test("ending a drag prevents subsequent movement", () => {
  const drag = createDragHarness();
  drag.controller.begin();
  drag.controller.end();
  drag.setCursorDip(700, 700);
  assert.equal(drag.controller.move(), false);
  assert.deepEqual(drag.position, [100, 100]);
});

test("display selection receives the proposed fixed-size window centre", () => {
  let selectedPoint = null;
  const drag = createWindowDragController({
    getCursorScreenPoint: () => ({ x: 500, y: 400 }),
    getWindowPosition: () => [100, 100],
    setWindowPosition() {},
    getDisplayNearestPoint: (point) => {
      selectedPoint = point;
      return { workArea: { x: 0, y: 0, width: 1920, height: 1080 } };
    },
    width: 240,
    height: 260
  });
  drag.begin();
  drag.move();
  assert.deepEqual(selectedPoint, { x: 620, y: 530 });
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

class FakeTarget {
  constructor() {
    this.listeners = new Map();
    this.classes = new Set();
    this.capturedPointer = null;
    this.classList = {
      add: (name) => this.classes.add(name),
      remove: (name) => this.classes.delete(name)
    };
  }
  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(listener);
  }
  removeEventListener(type, listener) { this.listeners.get(type)?.delete(listener); }
  setPointerCapture(id) { this.capturedPointer = id; }
  dispatch(type, event = {}) {
    const value = {
      type, pointerId: 1, button: 0, isPrimary: true,
      clientX: 0, clientY: 0,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() { this.propagationStopped = true; },
      ...event
    };
    for (const listener of this.listeners.get(type) || []) listener(value);
    return value;
  }
}

function interactionHarness() {
  const characterElement = new FakeTarget();
  const keyboardTarget = new FakeTarget();
  const calls = [];
  let state = "sleep";
  const controller = {
    getCurrentState: () => state,
    playOnce: (next) => { state = next; },
    requestState: (next) => { state = next; }
  };
  const desktopBridge = {
    beginWindowDrag: () => calls.push("begin"),
    moveWindowDrag: () => calls.push("move"),
    endWindowDrag: () => calls.push("end")
  };
  const interactions = createCharacterInteractions({
    characterElement, keyboardTarget, documentRef: { activeElement: null },
    controller, desktopBridge
  });
  const pointer = (type, x, y) => characterElement.dispatch(type, { clientX: x, clientY: y });
  return { characterElement, keyboardTarget, calls, interactions, controller, pointer, get state() { return state; } };
}

test("pointer capture starts lifecycle drag after the threshold and ends on release", () => {
  const state = interactionHarness();
  state.pointer("pointerdown", 10, 10);
  assert.equal(state.characterElement.capturedPointer, 1);
  state.pointer("pointermove", 14, 12);
  assert.deepEqual(state.calls, []);
  state.pointer("pointermove", 16, 10);
  assert.deepEqual(state.calls, ["begin", "move"]);
  state.pointer("pointermove", 26, 20);
  assert.deepEqual(state.calls, ["begin", "move", "move"]);
  state.pointer("pointerup", 26, 20);
  assert.deepEqual(state.calls, ["begin", "move", "move", "end"]);
  assert.equal(state.characterElement.classes.has("is-dragging"), false);
  state.characterElement.dispatch("click");
  assert.equal(state.state, "sleep");
  state.interactions.destroy();
});

test("pointer cancellation and lost capture both end an active native drag", () => {
  for (const eventName of ["pointercancel", "lostpointercapture"]) {
    const state = interactionHarness();
    state.pointer("pointerdown", 0, 0);
    state.pointer("pointermove", 8, 0);
    state.pointer(eventName, 8, 0);
    assert.deepEqual(state.calls, ["begin", "move", "end"]);
    assert.equal(state.characterElement.classes.has("is-dragging"), false);
    state.interactions.destroy();
  }
});

test("destroying renderer interactions ends any active native drag", () => {
  const state = interactionHarness();
  state.pointer("pointerdown", 0, 0);
  state.pointer("pointermove", 8, 0);
  state.interactions.destroy();
  assert.deepEqual(state.calls, ["begin", "move", "end"]);
});

test("a click below the drag threshold still triggers the existing yawn action", () => {
  const state = interactionHarness();
  state.pointer("pointerdown", 0, 0);
  state.pointer("pointermove", 3, 2);
  state.pointer("pointerup", 3, 2);
  state.characterElement.dispatch("click");
  assert.equal(state.state, "yawn");
  assert.deepEqual(state.calls, []);
  state.interactions.destroy();
});
