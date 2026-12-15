import test from "node:test";
import assert from "node:assert/strict";
import { createContextMenu } from "../src/scripts/interaction/context-menu.mjs";
import { createCharacterInteractions } from "../src/scripts/animation/character-interactions.mjs";

class FakeTarget {
  constructor({ width = 0, height = 0, left = 0, top = 0, action = null } = {}) {
    this.listeners = new Map();
    this.attributes = new Map();
    this.dataset = action ? { action } : {};
    this.style = {};
    this.hidden = false;
    this.disabled = false;
    this.width = width;
    this.height = height;
    this.left = left;
    this.top = top;
    this.classes = new Set();
    this.classList = {
      add: (name) => this.classes.add(name),
      remove: (name) => this.classes.delete(name),
      contains: (name) => this.classes.has(name)
    };
    this.parentElement = null;
    this.children = [];
    this.ownerDocument = null;
    this.capturedPointer = null;
    this.releasedPointers = new Set();
  }

  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(listener);
  }

  removeEventListener(type, listener) {
    this.listeners.get(type)?.delete(listener);
  }

  listenerCount(type) {
    return this.listeners.get(type)?.size || 0;
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }

  contains(target) {
    return target === this || this.children.some((child) => child.contains?.(target) || child === target);
  }

  querySelectorAll(selector) {
    return selector === '[role="menuitem"]' ? [...this.children] : [];
  }

  getBoundingClientRect() {
    return {
      x: this.left, y: this.top, left: this.left, top: this.top,
      width: this.width, height: this.height,
      right: this.left + this.width, bottom: this.top + this.height
    };
  }

  focus() {
    if (this.ownerDocument) this.ownerDocument.activeElement = this;
  }

  click() {
    this.dispatch("click");
  }

  setPointerCapture(pointerId) {
    this.capturedPointer = pointerId;
  }

  releasePointerCapture(pointerId) {
    this.releasedPointers.add(pointerId);
  }

  dispatch(type, properties = {}) {
    const event = {
      type,
      target: this,
      button: 0,
      pointerId: 1,
      pointerType: "mouse",
      isPrimary: true,
      clientX: 0,
      clientY: 0,
      shiftKey: false,
      key: "",
      repeat: false,
      isComposing: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() { this.propagationStopped = true; },
      ...properties
    };
    for (const listener of [...(this.listeners.get(type) || [])]) listener(event);
    return event;
  }
}

function setup({ state = "sleep", width = 240, height = 260 } = {}) {
  const documentRef = new FakeTarget();
  documentRef.activeElement = null;
  const windowRef = new FakeTarget();
  windowRef.innerWidth = width;
  windowRef.innerHeight = height;
  const trigger = new FakeTarget({ width: 80, height: 80, left: 80, top: 80 });
  trigger.ownerDocument = documentRef;
  const menu = new FakeTarget({ width: 170, height: 120 });
  menu.ownerDocument = documentRef;
  const wake = new FakeTarget({ action: "wake" });
  const sleep = new FakeTarget({ action: "sleep" });
  const feed = new FakeTarget({ action: "feed" });
  const exit = new FakeTarget({ action: "exit" });
  const feedCalls = [];
  for (const item of [wake, sleep, feed, exit]) {
    item.ownerDocument = documentRef;
    item.parentElement = menu;
    menu.children.push(item);
  }
  let currentState = state;
  const stateCalls = [];
  const exitCalls = [];
  const controller = {
    getCurrentState: () => currentState,
    requestState(next) {
      stateCalls.push(next);
      if (!["sleep", "idle", "walk"].includes(next)) return false;
      currentState = next;
      return true;
    },
    playOnce(next) {
      stateCalls.push(next);
      if (!["yawn", "sleepStretch"].includes(next)) return false;
      currentState = next;
      return true;
    }
  };
  const desktopBridge = {
    exitApp() { exitCalls.push("exit"); return true; }
  };
  const contextMenu = createContextMenu({
    documentRef, windowRef, triggerElement: trigger,
    menuElement: menu, controller, desktopBridge,
    onFeed: (event) => { feedCalls.push(event); return true; },
    getTimestamp: () => 456.75
  });
  return {
    documentRef, windowRef, trigger, menu, wake, sleep, feed, exit,
    controller, contextMenu, stateCalls, exitCalls, feedCalls,
    get state() { return currentState; },
    set state(next) { currentState = next; }
  };
}

function openByRightClick(state, x = 20, y = 30) {
  return state.documentRef.dispatch("contextmenu", {
    target: state.trigger, clientX: x, clientY: y, button: 2
  });
}

test("right-click opens the custom menu and suppresses Chromium's default menu", () => {
  const state = setup();
  const event = openByRightClick(state);
  assert.equal(event.defaultPrevented, true);
  assert.equal(event.propagationStopped, true);
  assert.equal(state.menu.hidden, false);
  assert.equal(state.trigger.getAttribute("aria-expanded"), "true");
  assert.equal(state.contextMenu.isOpen(), true);
  state.contextMenu.destroy();
});

test("right-clicking inside the custom menu is also suppressed without reopening it", () => {
  const state = setup();
  openByRightClick(state);
  const event = state.documentRef.dispatch("contextmenu", {
    target: state.wake, clientX: 15, clientY: 15, button: 2
  });
  assert.equal(event.defaultPrevented, true);
  assert.equal(state.contextMenu.isOpen(), true);
  state.contextMenu.destroy();
});

test("menu positioning clamps its rectangle inside the window viewport", () => {
  const state = setup();
  openByRightClick(state, 230, 250);
  assert.equal(state.menu.style.left, "62px");
  assert.equal(state.menu.style.top, "132px");
  state.contextMenu.destroy();
});

test("clicking outside the menu dismisses it", () => {
  const state = setup();
  openByRightClick(state);
  const outside = new FakeTarget();
  state.documentRef.dispatch("click", { target: outside });
  assert.equal(state.menu.hidden, true);
  assert.equal(state.trigger.getAttribute("aria-expanded"), "false");
  state.contextMenu.destroy();
});

test("outside dismissal restores focus from the hidden menu to Dash", () => {
  const state = setup();
  openByRightClick(state);
  state.documentRef.dispatch("click", { target: new FakeTarget() });
  assert.equal(state.documentRef.activeElement, state.trigger);
  state.contextMenu.destroy();
});

test("an open menu is repositioned when the renderer viewport changes", () => {
  const state = setup();
  openByRightClick(state, 230, 250);
  state.windowRef.innerWidth = 400;
  state.windowRef.innerHeight = 400;
  state.windowRef.dispatch("resize");
  assert.equal(state.menu.style.left, "222px");
  assert.equal(state.menu.style.top, "250px");
  state.contextMenu.destroy();
});

test("clicking the character while the menu is open also dismisses it", () => {
  const state = setup();
  openByRightClick(state);
  state.documentRef.dispatch("click", { target: state.trigger });
  assert.equal(state.menu.hidden, true);
  state.contextMenu.destroy();
});

test("Escape closes the menu and restores focus to the character", () => {
  const state = setup();
  state.trigger.focus();
  const open = state.documentRef.dispatch("keydown", {
    target: state.trigger, key: "F10", shiftKey: true
  });
  assert.equal(open.defaultPrevented, true);
  assert.equal(state.contextMenu.isOpen(), true);
  const escape = state.documentRef.dispatch("keydown", {
    target: state.wake, key: "Escape"
  });
  assert.equal(escape.defaultPrevented, true);
  assert.equal(state.menu.hidden, true);
  assert.equal(state.documentRef.activeElement, state.trigger);
  state.contextMenu.destroy();
});

test("ContextMenu key opens the menu and focuses its first available item", () => {
  const state = setup();
  state.trigger.focus();
  state.documentRef.dispatch("keydown", { target: state.trigger, key: "ContextMenu" });
  assert.equal(state.contextMenu.isOpen(), true);
  assert.equal(state.documentRef.activeElement, state.wake);
  state.contextMenu.destroy();
});

test("Enter and Space open the menu when Dash has keyboard focus", () => {
  for (const key of ["Enter", " "]) {
    const state = setup();
    state.trigger.focus();
    const event = state.documentRef.dispatch("keydown", { target: state.trigger, key });
    assert.equal(event.defaultPrevented, true);
    assert.equal(state.contextMenu.isOpen(), true);
    assert.equal(state.documentRef.activeElement, state.wake);
    state.contextMenu.destroy();
  }
});

test("keyboard navigation skips unavailable actions and supports Home and End", () => {
  const state = setup();
  openByRightClick(state);
  state.documentRef.dispatch("keydown", { key: "ArrowDown" });
  assert.equal(state.documentRef.activeElement, state.exit);
  state.documentRef.dispatch("keydown", { key: "ArrowUp" });
  assert.equal(state.documentRef.activeElement, state.wake);
  state.documentRef.dispatch("keydown", { key: "End" });
  assert.equal(state.documentRef.activeElement, state.exit);
  state.documentRef.dispatch("keydown", { key: "Home" });
  assert.equal(state.documentRef.activeElement, state.wake);
  state.contextMenu.destroy();
});

test("Enter activates the focused Wake Dash action", () => {
  const state = setup();
  openByRightClick(state);
  const event = state.documentRef.dispatch("keydown", { key: "Enter" });
  assert.equal(event.defaultPrevented, true);
  assert.equal(state.state, "yawn");
  assert.deepEqual(state.stateCalls, ["yawn"]);
  assert.equal(state.menu.hidden, true);
  state.contextMenu.destroy();
});

test("Space activates the focused menu item", () => {
  const state = setup();
  openByRightClick(state);
  const event = state.documentRef.dispatch("keydown", { key: " " });
  assert.equal(event.defaultPrevented, true);
  assert.equal(state.state, "yawn");
  assert.deepEqual(state.stateCalls, ["yawn"]);
  state.contextMenu.destroy();
});

test("Let Dash Sleep action returns the existing walking state to sleep", () => {
  const state = setup({ state: "walk" });
  openByRightClick(state);
  assert.equal(state.sleep.disabled, false);
  state.sleep.click();
  assert.equal(state.state, "sleepStretch");
  assert.deepEqual(state.stateCalls, ["sleepStretch"]);
  assert.equal(state.menu.hidden, true);
  state.contextMenu.destroy();
});

test("Exit Dash invokes only the scoped exit capability", () => {
  const state = setup();
  openByRightClick(state);
  state.exit.click();
  assert.deepEqual(state.exitCalls, ["exit"]);
  assert.equal(state.menu.hidden, true);
  state.contextMenu.destroy();
});

test("unavailable and unknown actions are disabled and cannot change application state", () => {
  const state = setup({ state: "yawn" });
  const unknown = new FakeTarget({ action: "format-disk" });
  unknown.ownerDocument = state.documentRef;
  unknown.parentElement = state.menu;
  state.menu.children.push(unknown);
  state.contextMenu.destroy();

  const reopened = createContextMenu({
    documentRef: state.documentRef,
    windowRef: state.windowRef,
    triggerElement: state.trigger,
    menuElement: state.menu,
    controller: state.controller,
    desktopBridge: { exitApp() { state.exitCalls.push("exit"); } }
  });
  openByRightClick(state);
  assert.equal(state.wake.disabled, true);
  assert.equal(state.sleep.disabled, true);
  assert.equal(unknown.disabled, true);
  state.wake.click();
  state.sleep.click();
  unknown.click();
  assert.equal(state.state, "yawn");
  assert.deepEqual(state.stateCalls, []);
  assert.deepEqual(state.exitCalls, []);
  reopened.destroy();
});

test("right-click does not initiate dragging and Shift petting does not open the menu", () => {
  const state = setup();
  const dragCalls = [];
  const controller = {
    getCurrentState: () => "sleep",
    playOnce() {},
    requestState: () => true
  };
  const interactions = createCharacterInteractions({
    characterElement: state.trigger,
    keyboardTarget: state.windowRef,
    documentRef: state.documentRef,
    controller,
    desktopBridge: {
      beginWindowDrag() { dragCalls.push("begin"); },
      moveWindowDrag() { dragCalls.push("move"); },
      endWindowDrag() { dragCalls.push("end"); }
    }
  });

  state.trigger.dispatch("pointerdown", { button: 0, clientX: 0, clientY: 0 });
  state.trigger.dispatch("pointermove", { clientX: 8, clientY: 0 });
  state.trigger.dispatch("pointerup", { clientX: 8, clientY: 0 });
  assert.deepEqual(dragCalls, ["begin", "move", "end"]);
  assert.equal(state.contextMenu.isOpen(), false);
  dragCalls.length = 0;

  state.trigger.dispatch("pointerdown", { button: 2, clientX: 10, clientY: 10 });
  openByRightClick(state);
  assert.deepEqual(dragCalls, []);
  assert.equal(state.contextMenu.isOpen(), true);

  state.contextMenu.close();
  state.trigger.dispatch("pointerdown", {
    button: 0, shiftKey: true, pointerType: "mouse", clientX: 0, clientY: 0
  });
  state.trigger.dispatch("pointermove", {
    shiftKey: true, clientX: 18, clientY: 0
  });
  state.trigger.dispatch("pointermove", {
    shiftKey: true, clientX: 6, clientY: 0
  });
  state.trigger.dispatch("pointermove", {
    shiftKey: true, clientX: 0, clientY: 0
  });
  assert.equal(state.contextMenu.isOpen(), false);
  assert.equal(state.trigger.classList.contains("is-petted"), true);
  assert.deepEqual(dragCalls, []);
  interactions.destroy();
  state.contextMenu.destroy();
});

test("destroy removes document, window, and menu-item listeners and resets temporary state", () => {
  const state = setup();
  openByRightClick(state);
  state.contextMenu.destroy();
  assert.equal(state.menu.hidden, true);
  assert.equal(state.trigger.getAttribute("aria-expanded"), "false");
  assert.equal(state.documentRef.listenerCount("contextmenu"), 0);
  assert.equal(state.documentRef.listenerCount("click"), 0);
  assert.equal(state.documentRef.listenerCount("keydown"), 0);
  assert.equal(state.windowRef.listenerCount("resize"), 0);
  assert.equal(state.wake.listenerCount("click"), 0);
  assert.equal(state.sleep.listenerCount("click"), 0);
  assert.equal(state.feed.listenerCount("click"), 0);
  assert.equal(state.exit.listenerCount("click"), 0);
});


test("Feed Dash is enabled only in stable idle and walk states", () => {
  for (const currentState of ["idle", "walk"]) {
    const state = setup({ state: currentState });
    openByRightClick(state);
    assert.equal(state.feed.disabled, false);
    state.contextMenu.destroy();
  }
  for (const currentState of ["sleep", "yawn", "sleepStretch"]) {
    const state = setup({ state: currentState });
    openByRightClick(state);
    assert.equal(state.feed.disabled, true);
    state.contextMenu.destroy();
  }
});

test("Feed Dash applies one feeding event and closes the menu", () => {
  const state = setup({ state: "idle" });
  openByRightClick(state);
  state.feed.click();
  assert.equal(state.feedCalls.length, 1);
  assert.equal(state.feedCalls[0].type, "feeding");
  assert.match(state.feedCalls[0].eventId, /^dash-feed-/);
  assert.equal(state.feedCalls[0].timestamp, 456.75);
  assert.equal(state.menu.hidden, true);
  state.contextMenu.destroy();
});

test("Feed Dash revalidates stable state when clicked after the menu opens", () => {
  const state = setup({ state: "walk" });
  openByRightClick(state);
  assert.equal(state.feed.disabled, false);
  state.state = "sleep";
  state.feed.click();
  assert.deepEqual(state.feedCalls, []);
  assert.equal(state.menu.hidden, false);
  state.contextMenu.destroy();
});

test("Feed Dash remains disabled when no feeding callback is supplied", () => {
  const state = setup({ state: "idle" });
  state.contextMenu.destroy();
  const menu = createContextMenu({
    documentRef: state.documentRef,
    windowRef: state.windowRef,
    triggerElement: state.trigger,
    menuElement: state.menu,
    controller: state.controller,
    desktopBridge: { exitApp() {} }
  });
  openByRightClick(state);
  assert.equal(state.feed.disabled, true);
  menu.destroy();
});
