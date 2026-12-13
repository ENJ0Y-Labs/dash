import test from "node:test";
import assert from "node:assert/strict";
import { isValidDragDiagnostic } from "../electron/drag-diagnostics.cjs";
import { createCharacterInteractions } from "../src/scripts/animation/character-interactions.mjs";
function validRecord() {
  const rect = { x: 0, y: 0, width: 240, height: 260, top: 0, right: 240, bottom: 260, left: 0 };
  return {
    dragId: "drag-1730000000000-1", event: "before-move",
    renderer: { timestamp: 42.5, viewport: { width: 240, height: 260 }, devicePixelRatio: 1.5, containerRect: { ...rect }, imageRect: { ...rect }, naturalImage: { width: 512, height: 512 }, computedTransform: "none" },
    pointer: { clientX: 40, clientY: 50, movementX: 5, movementY: -2, sentDeltaX: 0, sentDeltaY: 0, sentMoveRequest: false }
  };
}
test("accepts a bounded, correlated renderer diagnostic record", () => { assert.equal(isValidDragDiagnostic(validRecord()), true); });
test("rejects malformed, unexpected, or oversized diagnostic payloads", () => {
  const invalid = [
    null, [], { ...validRecord(), unexpected: true }, { ...validRecord(), dragId: "../../outside" }, { ...validRecord(), event: "arbitrary-command" },
    { ...validRecord(), renderer: { ...validRecord().renderer, devicePixelRatio: Infinity } },
    { ...validRecord(), renderer: { ...validRecord().renderer, computedTransform: "x".repeat(129) } },
    { ...validRecord(), pointer: { ...validRecord().pointer, clientX: NaN } },
    { ...validRecord(), renderer: { ...validRecord().renderer, imageRect: { x: 0 } } }
  ];
  for (const request of invalid) assert.equal(isValidDragDiagnostic(request), false);
});
class Target {
  constructor(rect = null) {
    this.listeners = new Map(); this.rect = rect; this.parentElement = null; this.classes = new Set();
    this.classList = { add: (name) => this.classes.add(name), remove: (name) => this.classes.delete(name) };
    this.naturalWidth = 512; this.naturalHeight = 512;
  }
  addEventListener(type, fn) { if (!this.listeners.has(type)) this.listeners.set(type, new Set()); this.listeners.get(type).add(fn); }
  removeEventListener(type, fn) { this.listeners.get(type)?.delete(fn); }
  setPointerCapture() {}
  getBoundingClientRect() { return this.rect; }
  dispatch(type, values = {}) {
    const event = { type, pointerId: 1, button: 0, isPrimary: true, clientX: 0, clientY: 0, movementX: 0, movementY: 0, preventDefault() {}, ...values };
    for (const fn of this.listeners.get(type) || []) fn(event);
  }
}
test("diagnostic samples correlate drag phases and the exact movement deltas", () => {
  const rect = { x: 0, y: 0, width: 240, height: 260, top: 0, right: 240, bottom: 260, left: 0 };
  const image = new Target({ ...rect }); const container = new Target({ ...rect }); image.parentElement = container;
  const keyboard = new Target(); keyboard.innerWidth = 240; keyboard.innerHeight = 260; keyboard.devicePixelRatio = 1.5;
  keyboard.performance = { now: () => 12 }; keyboard.getComputedStyle = () => ({ transform: "none" });
  const documentRef = { activeElement: null, querySelector: () => container };
  const records = []; const movements = [];
  const controller = { getCurrentState: () => "sleep", playOnce() {}, requestState() {} };
  const interactions = createCharacterInteractions({
    characterElement: image, keyboardTarget: keyboard, documentRef, controller,
    desktopBridge: {
      beginWindowDrag: () => movements.push("begin"),
      moveWindowDrag: () => movements.push("move"),
      endWindowDrag: () => movements.push("end")
    },
    diagnosticsBridge: { recordDragEvent: (record) => records.push(record) }
  });
  image.dispatch("pointerdown", { clientX: 10, clientY: 20 });
  image.dispatch("pointermove", { clientX: 18, clientY: 20, movementX: 8 });
  image.dispatch("pointermove", { clientX: 28, clientY: 25, movementX: 10, movementY: 5 });
  image.dispatch("pointerup", { clientX: 28, clientY: 25 });
  assert.deepEqual(records.map((record) => record.event), ["pointerdown", "drag-start", "before-move", "after-move", "before-move", "after-move", "pointerup"]);
  assert.equal(new Set(records.map((record) => record.dragId)).size, 1);
  assert.equal(records.every(isValidDragDiagnostic), true);
  assert.deepEqual(records.filter((record) => record.event === "before-move").map((record) => record.pointer.sentMoveRequest), [true, true]);
  assert.deepEqual(records.filter((record) => record.event === "before-move").map((record) => [record.pointer.sentDeltaX, record.pointer.sentDeltaY]), [[0, 0], [0, 0]]);
  assert.deepEqual(movements, ["begin", "move", "move", "end"]);
  interactions.destroy();
});
