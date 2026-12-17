import test from "node:test";
import assert from "node:assert/strict";
import { createPersonalityCoordinator } from "../src/scripts/personality/personality-coordinator.mjs";

const create = (overrides = {}) => createPersonalityCoordinator({ initialTimestamp: 10_000, ...overrides });

test("creates the initial frozen state and defaults to sleeping activity", () => {
  const coordinator = create();
  assert.deepEqual(coordinator.getState(), { energy: 80, hunger: 20, happiness: 70 });
  assert.equal(Object.isFrozen(coordinator.getState()), true);
  assert.equal(coordinator.getActivity(), "sleeping");
  coordinator.destroy();
});

test("requires a finite non-negative initial timestamp and valid initial activity", () => {
  for (const initialTimestamp of [undefined, -1, NaN, Infinity, "10"]) {
    assert.throws(() => createPersonalityCoordinator({ initialTimestamp }), RangeError);
  }
  assert.throws(() => create({ initialActivity: "sleep" }), TypeError);
});

test("restores an exact validated initial state without changing the default activity", () => {
  const supplied = { energy: 61.25, hunger: 42.5, happiness: 88.75 };
  const coordinator = create({ initialState: supplied });
  supplied.energy = 0;
  assert.deepEqual(coordinator.getState(), {
    energy: 61.25,
    hunger: 42.5,
    happiness: 88.75
  });
  assert.equal(Object.isFrozen(coordinator.getState()), true);
  assert.equal(coordinator.getActivity(), "sleeping");
  coordinator.destroy();
});

test("rejects invalid restored states without clamping or accepting extra runtime fields", () => {
  for (const initialState of [
    null,
    {},
    { energy: 80, hunger: 20 },
    { energy: 80, hunger: 20, happiness: 70, activity: "awake" },
    { energy: -1, hunger: 20, happiness: 70 },
    { energy: 101, hunger: 20, happiness: 70 },
    { energy: NaN, hunger: 20, happiness: 70 },
    { energy: Infinity, hunger: 20, happiness: 70 }
  ]) {
    assert.throws(() => create({ initialState }), TypeError);
  }
});

test("restored-state validation rejects accessors without invoking them", () => {
  let getterCalls = 0;
  const initialState = { hunger: 20, happiness: 70 };
  Object.defineProperty(initialState, "energy", {
    enumerable: true,
    get() {
      getterCalls += 1;
      throw new Error("must not execute");
    }
  });
  assert.throws(() => create({ initialState }), TypeError);
  assert.equal(getterCalls, 0);
});

test("advances sleeping time using the supplied monotonic timestamp", () => {
  const coordinator = create();
  coordinator.advanceTo(70_000);
  assert.deepEqual(coordinator.getState(), { energy: 82, hunger: 20.5, happiness: 70 });
  coordinator.destroy();
});

test("advances awake time and preserves fractional elapsed milliseconds", () => {
  const coordinator = create({ initialActivity: "awake" });
  coordinator.advanceTo(40_000);
  assert.deepEqual(coordinator.getState(), { energy: 79.5, hunger: 20.25, happiness: 70 });
  coordinator.destroy();
});

test("zero elapsed time does not publish an unnecessary update", () => {
  const coordinator = create();
  let calls = 0;
  coordinator.subscribe(() => calls++);
  coordinator.advanceTo(10_000);
  assert.equal(calls, 0);
  coordinator.destroy();
});

test("rejects invalid and backwards timestamps without advancing the clock", () => {
  const coordinator = create();
  assert.throws(() => coordinator.advanceTo(9_999), RangeError);
  assert.throws(() => coordinator.advanceTo(NaN), RangeError);
  coordinator.advanceTo(40_000);
  assert.equal(coordinator.getState().energy, 81);
  coordinator.destroy();
});

test("activity changes first accrue elapsed time using the previous activity", () => {
  const coordinator = create({ initialActivity: "sleeping" });
  coordinator.setActivity("awake", 70_000);
  assert.deepEqual(coordinator.getState(), { energy: 82, hunger: 20.5, happiness: 70 });
  assert.equal(coordinator.getActivity(), "awake");
  coordinator.advanceTo(100_000);
  assert.deepEqual(coordinator.getState(), { energy: 81.5, hunger: 20.75, happiness: 70 });
  coordinator.destroy();
});

test("rejects an invalid activity without changing state or timestamp", () => {
  const coordinator = create();
  assert.throws(() => coordinator.setActivity("sleep", 70_000), TypeError);
  coordinator.advanceTo(70_000);
  assert.equal(coordinator.getState().energy, 82);
  coordinator.destroy();
});

test("feeding advances elapsed time before applying the action", () => {
  const coordinator = create({ initialActivity: "awake" });
  assert.equal(coordinator.applyAction({ eventId: "dash-action-1", type: "feeding", timestamp: 70_000 }), true);
  assert.deepEqual(coordinator.getState(), { energy: 79, hunger: 0, happiness: 70 });
  coordinator.destroy();
});

test("successful petting applies its action effect exactly once", () => {
  const coordinator = create({ initialActivity: "awake" });
  const event = { eventId: "dash-action-2", type: "successful-petting", timestamp: 10_000 };
  assert.equal(coordinator.applyAction(event), true);
  assert.equal(coordinator.applyAction(event), false);
  assert.equal(coordinator.getState().happiness, 75);
  coordinator.destroy();
});

test("duplicate actions do not advance the clock or publish another event", () => {
  const coordinator = create({ initialActivity: "awake" });
  const events = [];
  coordinator.subscribe((_state, change) => events.push(change));
  const event = { eventId: "dash-action-3", type: "feeding", timestamp: 10_000 };
  coordinator.applyAction(event);
  assert.equal(coordinator.applyAction({ ...event, timestamp: 70_000 }), false);
  coordinator.advanceTo(70_000);
  assert.equal(coordinator.getState().energy, 79);
  assert.equal(events.filter((change) => change.reason === "action").length, 1);
  coordinator.destroy();
});

test("invalid or stale action events cannot partially advance state or clock", () => {
  const coordinator = create({ initialActivity: "awake" });
  for (const event of [
    null,
    { eventId: "x", type: "feeding", timestamp: 70_000, extra: true },
    { eventId: "", type: "feeding", timestamp: 70_000 },
    { eventId: "x", type: "unknown", timestamp: 70_000 },
    { eventId: "x", type: "feeding", timestamp: -1 },
    { eventId: "x", type: "feeding", timestamp: 9_999 }
  ]) assert.throws(() => coordinator.applyAction(event));
  coordinator.advanceTo(70_000);
  assert.equal(coordinator.getState().energy, 79);
  coordinator.destroy();
});

test("action validation rejects accessor properties without executing getters", () => {
  const coordinator = create();
  let getterCalls = 0;
  const event = { type: "feeding", timestamp: 70_000 };
  Object.defineProperty(event, "eventId", { enumerable: true, get() { getterCalls++; throw new Error("getter"); } });
  assert.throws(() => coordinator.applyAction(event), TypeError);
  assert.equal(getterCalls, 0);
  coordinator.destroy();
});

test("publishes frozen state and metadata to subscribers", () => {
  const coordinator = create();
  let received;
  coordinator.subscribe((state, change) => { received = { state, change }; });
  coordinator.applyAction({ eventId: "dash-action-4", type: "feeding", timestamp: 10_000 });
  assert.equal(Object.isFrozen(received.state), true);
  assert.equal(Object.isFrozen(received.change), true);
  assert.equal(Object.isFrozen(received.change.metadata), true);
  assert.throws(() => { received.state.hunger = 100; }, TypeError);
  coordinator.destroy();
});

test("isolates subscriber failures and continues notifying other subscribers", () => {
  const errors = [];
  const coordinator = create({ onListenerError: (error) => errors.push(error.message) });
  const calls = [];
  coordinator.subscribe(() => { throw new Error("broken listener"); });
  coordinator.subscribe((_state, change) => calls.push(change.reason));
  coordinator.advanceTo(70_000);
  assert.deepEqual(calls, ["time"]);
  assert.deepEqual(errors, ["broken listener"]);
  coordinator.destroy();
});

test("unsubscribe is idempotent and prevents later notifications", () => {
  const coordinator = create();
  let calls = 0;
  const unsubscribe = coordinator.subscribe(() => calls++);
  unsubscribe();
  unsubscribe();
  coordinator.advanceTo(70_000);
  assert.equal(calls, 0);
  coordinator.destroy();
});

test("destroy is idempotent and rejects future mutation or subscription", () => {
  const coordinator = create();
  coordinator.destroy();
  coordinator.destroy();
  assert.throws(() => coordinator.advanceTo(70_000), /destroyed/);
  assert.throws(() => coordinator.setActivity("awake", 70_000), /destroyed/);
  assert.throws(() => coordinator.applyAction({ eventId: "x", type: "feeding", timestamp: 10_000 }), /destroyed/);
  assert.throws(() => coordinator.subscribe(() => {}), /destroyed/);
});


test("rebases the monotonic timestamp without counting suspended time", () => {
  const coordinator = create({ initialActivity: "awake" });
  coordinator.advanceTo(40_000);
  const before = coordinator.getState();
  coordinator.rebaseTimestamp(10_000_000);
  assert.strictEqual(coordinator.getState(), before);
  coordinator.advanceTo(10_060_000);
  assert.deepEqual(coordinator.getState(), { energy: 78.5, hunger: 20.75, happiness: 70 });
  coordinator.destroy();
});

test("rejects a backwards rebase without changing the current state", () => {
  const coordinator = create();
  coordinator.advanceTo(40_000);
  assert.throws(() => coordinator.rebaseTimestamp(39_999), RangeError);
  coordinator.advanceTo(70_000);
  assert.equal(coordinator.getState().energy, 82);
  coordinator.destroy();
});
