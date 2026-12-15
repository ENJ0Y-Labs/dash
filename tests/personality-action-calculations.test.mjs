import test from "node:test";
import assert from "node:assert/strict";
import {
  applyFeeding,
  applySuccessfulPetting
} from "../src/scripts/personality/personality-action-calculations.mjs";

const INITIAL_STATE = Object.freeze({
  energy: 80,
  hunger: 20,
  happiness: 70
});

const state = (overrides = {}) => ({
  energy: 80,
  hunger: 50,
  happiness: 70,
  ...overrides
});

test("feeding reduces hunger by 30 and preserves other needs", () => {
  assert.deepEqual(applyFeeding(INITIAL_STATE), {
    energy: 80,
    hunger: 0,
    happiness: 70
  });
});

test("feeding clamps hunger at zero", () => {
  assert.equal(applyFeeding(state({ hunger: 20 })).hunger, 0);
  assert.equal(applyFeeding(state({ hunger: 0 })).hunger, 0);
});

test("feeding preserves decimal hunger values without rounding", () => {
  assert.equal(applyFeeding(state({ hunger: 45.75 })).hunger, 15.75);
  assert.equal(applyFeeding(state({ hunger: 30.25 })).hunger, 0.25);
});

test("successful petting increases happiness by 5 and preserves other needs", () => {
  assert.deepEqual(applySuccessfulPetting(INITIAL_STATE), {
    energy: 80,
    hunger: 20,
    happiness: 75
  });
});

test("successful petting clamps happiness at 100", () => {
  assert.equal(applySuccessfulPetting(state({ happiness: 98 })).happiness, 100);
  assert.equal(applySuccessfulPetting(state({ happiness: 100 })).happiness, 100);
});

test("successful petting preserves decimal happiness values without rounding", () => {
  assert.equal(applySuccessfulPetting(state({ happiness: 90.25 })).happiness, 95.25);
  assert.equal(applySuccessfulPetting(state({ happiness: 94.75 })).happiness, 99.75);
});

test("both actions preserve every unaffected attribute", () => {
  const current = state({ energy: 12.5, hunger: 64.25, happiness: 33.75 });

  assert.deepEqual(applyFeeding(current), {
    energy: 12.5,
    hunger: 34.25,
    happiness: 33.75
  });
  assert.deepEqual(applySuccessfulPetting(current), {
    energy: 12.5,
    hunger: 64.25,
    happiness: 38.75
  });
});

test("both actions leave their input state unchanged", () => {
  const current = state({ energy: 12.5, hunger: 64.25, happiness: 33.75 });
  const before = { ...current };

  applyFeeding(current);
  applySuccessfulPetting(current);

  assert.deepEqual(current, before);
});

test("both actions return new frozen states", () => {
  const current = state();
  const fed = applyFeeding(current);
  const petted = applySuccessfulPetting(current);

  assert.notStrictEqual(fed, current);
  assert.notStrictEqual(petted, current);
  assert.equal(Object.isFrozen(fed), true);
  assert.equal(Object.isFrozen(petted), true);
  assert.throws(() => { fed.hunger = 50; }, TypeError);
  assert.throws(() => { petted.happiness = 50; }, TypeError);
});

test("repeated feeding remains clamped at zero", () => {
  const first = applyFeeding(state({ hunger: 10 }));
  const second = applyFeeding(first);
  const third = applyFeeding(second);

  assert.equal(first.hunger, 0);
  assert.equal(second.hunger, 0);
  assert.equal(third.hunger, 0);
});

test("repeated successful petting remains clamped at 100", () => {
  const first = applySuccessfulPetting(state({ happiness: 98 }));
  const second = applySuccessfulPetting(first);
  const third = applySuccessfulPetting(second);

  assert.equal(first.happiness, 100);
  assert.equal(second.happiness, 100);
  assert.equal(third.happiness, 100);
});

test("feeding rejects null, arrays, malformed objects and invalid need values", () => {
  const invalidStates = [
    null,
    [],
    {},
    { energy: 80, hunger: 20 },
    { energy: 80, hunger: 20, happiness: 70, mood: "happy" },
    { energy: -1, hunger: 20, happiness: 70 },
    { energy: 80, hunger: 101, happiness: 70 },
    { energy: 80, hunger: NaN, happiness: 70 },
    { energy: 80, hunger: Infinity, happiness: 70 },
    { energy: 80, hunger: "20", happiness: 70 }
  ];

  for (const invalidState of invalidStates) {
    assert.throws(() => applyFeeding(invalidState), TypeError);
  }
});

test("successful petting rejects null, arrays, malformed objects and invalid need values", () => {
  const invalidStates = [
    null,
    [],
    {},
    { energy: 80, hunger: 20 },
    { energy: 80, hunger: 20, happiness: 70, mood: "happy" },
    { energy: -1, hunger: 20, happiness: 70 },
    { energy: 80, hunger: 20, happiness: 101 },
    { energy: 80, hunger: 20, happiness: NaN },
    { energy: 80, hunger: 20, happiness: -Infinity },
    { energy: 80, hunger: 20, happiness: "70" }
  ];

  for (const invalidState of invalidStates) {
    assert.throws(() => applySuccessfulPetting(invalidState), TypeError);
  }
});

test("feeding validation rejects accessor properties without executing getters", () => {
  let getterCalls = 0;
  const accessorState = { energy: 80, hunger: 20, happiness: 70 };
  Object.defineProperty(accessorState, "hunger", {
    enumerable: true,
    get() {
      getterCalls += 1;
      throw new Error("malicious getter executed");
    }
  });

  assert.throws(() => applyFeeding(accessorState), TypeError);
  assert.equal(getterCalls, 0);
});

test("petting validation rejects accessor properties without executing getters", () => {
  let getterCalls = 0;
  const accessorState = { energy: 80, hunger: 20, happiness: 70 };
  Object.defineProperty(accessorState, "happiness", {
    enumerable: true,
    get() {
      getterCalls += 1;
      throw new Error("malicious getter executed");
    }
  });

  assert.throws(() => applySuccessfulPetting(accessorState), TypeError);
  assert.equal(getterCalls, 0);
});
