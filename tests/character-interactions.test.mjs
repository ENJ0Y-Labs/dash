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
  constructor() {
    this.listeners = new Map();
    this.classes = new Set();
    this.classList = {
      add: (name) => this.classes.add(name),
      remove: (name) => this.classes.delete(name),
      contains: (name) => this.classes.has(name)
    };
    this.capturedPointers = new Set();
    this.releasedPointers = new Set();
    this.offsetWidth = 256;
  }
  setPointerCapture(pointerId) { this.capturedPointers.add(pointerId); }
  releasePointerCapture(pointerId) {
    this.releasedPointers.add(pointerId);
    this.capturedPointers.delete(pointerId);
  }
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

function setup({ desktopBridge = null, roamingController = null, onSuccessfulPetting = null, getTimestamp = null, onManualActivity = null } = {}) {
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
    controller,
    desktopBridge,
    roamingController,
    onSuccessfulPetting,
    getTimestamp,
    onManualActivity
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

test("clicking after wake starts walking, and clicking while walking returns to idle", () => {
  const state = setup();
  state.characterElement.dispatch("click");
  assert.equal(state.controller.getCurrentState(), "yawn");
  finishOneShot(state.scheduler, animationDefinitions.yawn.frames.length);
  assert.equal(state.controller.getCurrentState(), "wakeStretch");
  finishOneShot(state.scheduler, animationDefinitions.wakeStretch.frames.length);
  assert.equal(state.controller.getCurrentState(), "idle");
  state.characterElement.dispatch("click");
  assert.equal(state.controller.getCurrentState(), "walk");
  state.characterElement.dispatch("click");
  assert.equal(state.controller.getCurrentState(), "idle");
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
  state.controller.requestState("walk");
  press(state.keyboardTarget, "z");
  assert.equal(state.controller.getCurrentState(), "sleepStretch");
  finishOneShot(state.scheduler, animationDefinitions.sleepStretch.frames.length);
  assert.equal(state.controller.getCurrentState(), "sleep");
  assert.equal(state.scheduler.jobs.size, 1);
  state.interactions.destroy();
  state.controller.destroy();
});

test("R reverses roaming only while Dash is in the walking state", () => {
  const calls = [];
  const roamingController = { reverse: () => calls.push("reverse") };
  const state = setup({ roamingController });
  state.controller.requestState("walk");
  press(state.keyboardTarget, "r");
  assert.deepEqual(calls, ["reverse"]);
  state.controller.requestState("sleep");
  press(state.keyboardTarget, "r");
  assert.deepEqual(calls, ["reverse"]);
  state.interactions.destroy();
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
  assert.equal(yawn.controller.getCurrentState(), "wakeStretch");
  finishOneShot(yawn.scheduler, animationDefinitions.wakeStretch.frames.length);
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


test("waking chains yawn then stretch then idle without starting roaming", () => {
  const state = setup();
  state.characterElement.dispatch("click");
  assert.equal(state.controller.getCurrentState(), "yawn");
  finishOneShot(state.scheduler, animationDefinitions.yawn.frames.length);
  assert.equal(state.controller.getCurrentState(), "wakeStretch");
  finishOneShot(state.scheduler, animationDefinitions.wakeStretch.frames.length);
  assert.equal(state.controller.getCurrentState(), "idle");
  assert.equal(state.scheduler.jobs.size, 1);
  state.interactions.destroy();
  state.controller.destroy();
});

test("clicking idle starts walking from the existing state without a spawn reset", () => {
  const state = setup();
  state.controller.requestState("idle");
  state.characterElement.dispatch("click");
  assert.equal(state.controller.getCurrentState(), "walk");
  state.interactions.destroy();
  state.controller.destroy();
});

test("sleeping is entered only after the sleep stretch finishes", () => {
  const state = setup();
  state.controller.requestState("idle");
  press(state.keyboardTarget, "z");
  assert.equal(state.controller.getCurrentState(), "sleepStretch");
  finishOneShot(state.scheduler, animationDefinitions.sleepStretch.frames.length);
  assert.equal(state.controller.getCurrentState(), "sleep");
  state.interactions.destroy();
  state.controller.destroy();
});

test("dragging while walking pauses the animation and resumes once at release", () => {
  const state = setup();
  state.controller.requestState("walk");
  assert.equal(state.scheduler.jobs.size, 1);
  state.characterElement.dispatch("pointerdown", pointerEvent("pointerdown"));
  state.characterElement.dispatch("pointermove", pointerEvent("pointermove", { clientX: 20 }));
  assert.equal(state.controller.getCurrentState(), "walk");
  assert.equal(state.scheduler.jobs.size, 0);
  state.characterElement.dispatch("pointerup", pointerEvent("pointerup", { clientX: 20 }));
  assert.equal(state.scheduler.jobs.size, 1);
  state.interactions.destroy();
  state.controller.destroy();
});

test("dragging while idle or sleeping preserves the animation state", () => {
  for (const initialState of ["idle", "sleep"]) {
    const state = setup();
    state.controller.requestState(initialState);
    state.characterElement.dispatch("pointerdown", pointerEvent("pointerdown"));
    state.characterElement.dispatch("pointermove", pointerEvent("pointermove", { clientX: 20 }));
    state.characterElement.dispatch("pointerup", pointerEvent("pointerup", { clientX: 20 }));
    assert.equal(state.controller.getCurrentState(), initialState);
    state.interactions.destroy();
    state.controller.destroy();
  }
});

test("pointer entry pauses walking and pointer exit resumes it", () => {
  const calls = [];
  const roamingController = {
    pause: (reason) => calls.push(["pause", reason]),
    resume: (reason) => calls.push(["resume", reason])
  };
  const state = setup({ roamingController });
  state.controller.requestState("walk");
  state.characterElement.dispatch("pointerenter");
  assert.equal(state.scheduler.jobs.size, 0);
  state.characterElement.dispatch("pointerleave");
  assert.equal(state.scheduler.jobs.size, 1);
  assert.deepEqual(calls, [["pause", "hover"], ["resume", "hover"]]);
  state.interactions.destroy();
  state.controller.destroy();
});

test("pointer exit cannot resume walking while dragging remains an active pause reason", () => {
  const state = setup();
  state.controller.requestState("walk");
  state.characterElement.dispatch("pointerenter");
  state.characterElement.dispatch("pointerdown", pointerEvent("pointerdown"));
  state.characterElement.dispatch("pointermove", pointerEvent("pointermove", { clientX: 20 }));
  state.characterElement.dispatch("pointerleave");
  assert.equal(state.scheduler.jobs.size, 0);
  state.characterElement.dispatch("pointerup", pointerEvent("pointerup", { clientX: 20 }));
  assert.equal(state.scheduler.jobs.size, 1);
  state.interactions.destroy();
  state.controller.destroy();
});

test("interaction listeners are removed when the page is destroyed", () => {
  const state = setup();
  assert.equal(state.characterElement.listenerCount("click"), 1);
  assert.equal(state.characterElement.listenerCount("pointerenter"), 1);
  assert.equal(state.characterElement.listenerCount("pointerleave"), 1);
  assert.equal(state.keyboardTarget.listenerCount("keydown"), 1);
  state.interactions.destroy();
  state.interactions.destroy();
  assert.equal(state.characterElement.listenerCount("click"), 0);
  assert.equal(state.characterElement.listenerCount("pointerenter"), 0);
  assert.equal(state.characterElement.listenerCount("pointerleave"), 0);
  assert.equal(state.keyboardTarget.listenerCount("keydown"), 0);
  state.controller.destroy();
});


function pointerEvent(type, overrides = {}) {
  return {
    type, pointerId: 1, pointerType: "mouse", button: 0, isPrimary: true,
    clientX: 10, clientY: 10, shiftKey: false, defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { this.propagationStopped = true; },
    ...overrides
  };
}

test("ordinary dragging retains the six-pixel threshold and native bridge lifecycle", () => {
  const calls = [];
  const state = setup({
    desktopBridge: {
      beginWindowDrag() { calls.push("begin"); },
      moveWindowDrag() { calls.push("move"); },
      endWindowDrag() { calls.push("end"); }
    }
  });
  state.characterElement.dispatch("pointerdown", pointerEvent("pointerdown"));
  state.characterElement.dispatch("pointermove", pointerEvent("pointermove", { clientX: 15 }));
  assert.deepEqual(calls, []);
  assert.equal(state.characterElement.classList.contains("is-dragging"), false);

  state.characterElement.dispatch("pointermove", pointerEvent("pointermove", { clientX: 16 }));
  assert.deepEqual(calls, ["begin", "move"]);
  assert.equal(state.characterElement.classList.contains("is-dragging"), true);
  state.characterElement.dispatch("pointerup", pointerEvent("pointerup", { clientX: 16 }));
  assert.deepEqual(calls, ["begin", "move", "end"]);
  assert.equal(state.characterElement.classList.contains("is-dragging"), false);
  state.characterElement.dispatch("click", { shiftKey: false });
  assert.equal(state.controller.getCurrentState(), "sleep");
  state.interactions.destroy();
  state.controller.destroy();
});

test("Shift plus left mouse back-and-forth stroke triggers only the CSS petting response", () => {
  const calls = [];
  const state = setup({
    desktopBridge: {
      beginWindowDrag() { calls.push("begin"); },
      moveWindowDrag() { calls.push("move"); },
      endWindowDrag() { calls.push("end"); }
    }
  });
  state.characterElement.dispatch("pointerdown", pointerEvent("pointerdown", { shiftKey: true }));
  state.characterElement.dispatch("pointermove", pointerEvent("pointermove", { clientX: 16, shiftKey: true }));
  state.characterElement.dispatch("pointermove", pointerEvent("pointermove", { clientX: 36, shiftKey: true }));
  assert.equal(state.characterElement.classList.contains("is-petted"), false);
  state.characterElement.dispatch("pointermove", pointerEvent("pointermove", { clientX: 14, shiftKey: true }));
  assert.equal(state.characterElement.classList.contains("is-petted"), true);
  assert.deepEqual(calls, []);
  state.characterElement.dispatch("pointerup", pointerEvent("pointerup", { clientX: 14, shiftKey: true }));
  state.characterElement.dispatch("click", { shiftKey: false });
  assert.equal(state.controller.getCurrentState(), "sleep");
  state.characterElement.dispatch("animationend", { animationName: "dash-pet-response" });
  assert.equal(state.characterElement.classList.contains("is-petted"), false);
  state.interactions.destroy();
  state.controller.destroy();
});

test("a short Shift stroke is cancelled without petting, dragging or click-to-yawn", () => {
  const calls = [];
  const state = setup({
    desktopBridge: {
      beginWindowDrag() { calls.push("begin"); },
      moveWindowDrag() { calls.push("move"); },
      endWindowDrag() { calls.push("end"); }
    }
  });
  state.characterElement.dispatch("pointerdown", pointerEvent("pointerdown", { shiftKey: true }));
  state.characterElement.dispatch("pointermove", pointerEvent("pointermove", { clientX: 14, shiftKey: true }));
  state.characterElement.dispatch("pointerup", pointerEvent("pointerup", { clientX: 14, shiftKey: true }));
  state.characterElement.dispatch("click", { shiftKey: false });
  assert.equal(state.controller.getCurrentState(), "sleep");
  assert.equal(state.characterElement.classList.contains("is-petted"), false);
  assert.deepEqual(calls, []);
  state.interactions.destroy();
  state.controller.destroy();
});

test("releasing Shift during a petting stroke cancels it without falling back to dragging", () => {
  const calls = [];
  const state = setup({
    desktopBridge: {
      beginWindowDrag() { calls.push("begin"); },
      moveWindowDrag() { calls.push("move"); },
      endWindowDrag() { calls.push("end"); }
    }
  });
  state.characterElement.dispatch("pointerdown", pointerEvent("pointerdown", { shiftKey: true }));
  state.characterElement.dispatch("pointermove", pointerEvent("pointermove", { clientX: 30, shiftKey: false }));
  state.characterElement.dispatch("pointerup", pointerEvent("pointerup", { clientX: 30, shiftKey: false }));
  state.characterElement.dispatch("click", { shiftKey: false });
  assert.equal(state.controller.getCurrentState(), "sleep");
  assert.equal(state.characterElement.classList.contains("is-petted"), false);
  assert.deepEqual(calls, []);
  state.interactions.destroy();
  state.controller.destroy();
});

test("pointer cancellation and lost capture clear an unfinished petting gesture", () => {
  const state = setup();
  state.characterElement.dispatch("pointerdown", pointerEvent("pointerdown", { shiftKey: true }));
  state.characterElement.dispatch("pointermove", pointerEvent("pointermove", { clientX: 16, shiftKey: true }));
  state.characterElement.dispatch("pointercancel", pointerEvent("pointercancel"));
  assert.equal(state.characterElement.classList.contains("is-petted"), false);

  state.characterElement.dispatch("pointerdown", pointerEvent("pointerdown", { shiftKey: true }));
  state.characterElement.dispatch("lostpointercapture", pointerEvent("lostpointercapture"));
  assert.equal(state.characterElement.classList.contains("is-petted"), false);
  state.interactions.destroy();
  state.controller.destroy();
});

test("renderer teardown releases pointer capture and removes petting listeners and styles", () => {
  const state = setup();
  state.characterElement.dispatch("pointerdown", pointerEvent("pointerdown", { shiftKey: true }));
  state.characterElement.dispatch("pointermove", pointerEvent("pointermove", { clientX: 16, shiftKey: true }));
  state.characterElement.classes.add("is-petted");
  state.interactions.destroy();
  assert.equal(state.characterElement.releasedPointers.has(1), true);
  assert.equal(state.characterElement.classList.contains("is-petted"), false);
  assert.equal(state.characterElement.listenerCount("animationend"), 0);
  assert.equal(state.characterElement.listenerCount("pointermove"), 0);
  assert.equal(state.characterElement.listenerCount("click"), 0);
  state.controller.destroy();
});


test("successful petting emits one timestamped action when the existing gesture completes", () => {
  const events = [];
  let timestampCalls = 0;
  const state = setup({
    onSuccessfulPetting: (event) => events.push(event),
    getTimestamp: () => { timestampCalls += 1; return 123.5; }
  });
  state.characterElement.dispatch("pointerdown", pointerEvent("pointerdown", { shiftKey: true }));
  state.characterElement.dispatch("pointermove", pointerEvent("pointermove", { clientX: 16, shiftKey: true }));
  state.characterElement.dispatch("pointermove", pointerEvent("pointermove", { clientX: 36, shiftKey: true }));
  state.characterElement.dispatch("pointermove", pointerEvent("pointermove", { clientX: 14, shiftKey: true }));
  state.characterElement.dispatch("pointermove", pointerEvent("pointermove", { clientX: 12, shiftKey: true }));
  assert.equal(events.length, 1);
  assert.equal(events[0].type, "successful-petting");
  assert.match(events[0].eventId, /^dash-petting-/);
  assert.equal(events[0].timestamp, 123.5);
  assert.equal(timestampCalls, 1);
  state.characterElement.dispatch("pointerup", pointerEvent("pointerup", { clientX: 12, shiftKey: true }));
  assert.equal(events.length, 1);
  state.interactions.destroy();
  state.controller.destroy();
});

test("cancelled and incomplete petting gestures do not emit action events", () => {
  const events = [];
  const state = setup({
    onSuccessfulPetting: (event) => events.push(event),
    getTimestamp: () => 500
  });
  state.characterElement.dispatch("pointerdown", pointerEvent("pointerdown", { shiftKey: true }));
  state.characterElement.dispatch("pointermove", pointerEvent("pointermove", { clientX: 14, shiftKey: true }));
  state.characterElement.dispatch("pointerup", pointerEvent("pointerup", { clientX: 14, shiftKey: true }));
  assert.deepEqual(events, []);
  state.interactions.destroy();
  state.controller.destroy();
});

test("passive hover is not manual activity, while clicks and deliberate shortcuts are", () => {
  const activities = [];
  const state = setup({ onManualActivity: reason => activities.push(reason) });
  state.controller.requestState("walk");
  state.characterElement.dispatch("pointerenter");
  state.characterElement.dispatch("pointerleave");
  assert.deepEqual(activities, []);
  state.characterElement.dispatch("click");
  press(state.keyboardTarget, "s");
  assert.deepEqual(activities, ["character-click", "keyboard-stretch"]);
  state.interactions.destroy();
  state.controller.destroy();
});
test("a drag is manual activity only after crossing the existing drag threshold", () => {
  const activities = [];
  const state = setup({ onManualActivity: reason => activities.push(reason) });
  state.characterElement.dispatch("pointerdown", pointerEvent("pointerdown"));
  state.characterElement.dispatch("pointermove", pointerEvent("pointermove", { clientX: 15 }));
  assert.deepEqual(activities, []);
  state.characterElement.dispatch("pointermove", pointerEvent("pointermove", { clientX: 16 }));
  assert.deepEqual(activities, ["dragging"]);
  state.characterElement.dispatch("pointerup", pointerEvent("pointerup", { clientX: 16 }));
  state.interactions.destroy();
  state.controller.destroy();
});
