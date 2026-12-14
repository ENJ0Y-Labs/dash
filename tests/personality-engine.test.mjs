import test from "node:test";
import assert from "node:assert/strict";
import {
  createInitialPersonalityState,
  isValidNeedValue,
  isValidPersonalityState,
  updatePersonalityState
} from "../src/scripts/personality/personality-engine.mjs";

const INITIAL_STATE = {
  energy: 80,
  hunger: 20,
  happiness: 70
};

test("initial personality state contains the approved need values", () => {
  assert.deepEqual(createInitialPersonalityState(), INITIAL_STATE);
});

test("need values accept finite numbers within the inclusive 0-100 range", () => {
  for (const value of [0, 1, 50, 99, 100, 0.5, 99.9]) {
    assert.equal(isValidNeedValue(value), true, String(value));
  }
});

test("need values reject values outside the range and non-numbers", () => {
  for (const value of [-1, 100.01, NaN, Infinity, -Infinity, "50", null, true, undefined]) {
    assert.equal(isValidNeedValue(value), false, String(value));
  }
});

test("personality state validation requires exactly three valid needs", () => {
  assert.equal(isValidPersonalityState(INITIAL_STATE), true);
  assert.equal(isValidPersonalityState({ ...INITIAL_STATE, energy: 0 }), true);
  assert.equal(isValidPersonalityState({ ...INITIAL_STATE, happiness: 100 }), true);
  assert.equal(isValidPersonalityState({ ...INITIAL_STATE, hunger: -1 }), false);
  assert.equal(isValidPersonalityState({ ...INITIAL_STATE, energy: 101 }), false);
  assert.equal(isValidPersonalityState({ ...INITIAL_STATE, happiness: NaN }), false);
  assert.equal(isValidPersonalityState({ energy: 80, hunger: 20 }), false);
  assert.equal(isValidPersonalityState({ ...INITIAL_STATE, mood: "happy" }), false);
  assert.equal(isValidPersonalityState(null), false);
  assert.equal(isValidPersonalityState([]), false);
});

test("state updates change only supplied needs and preserve omitted values", () => {
  const current = createInitialPersonalityState();
  const next = updatePersonalityState(current, { hunger: 35.5 });

  assert.deepEqual(next, { energy: 80, hunger: 35.5, happiness: 70 });
  assert.notStrictEqual(next, current);
  assert.deepEqual(current, INITIAL_STATE);
});

test("repeating the same update produces the same state", () => {
  const current = createInitialPersonalityState();
  const first = updatePersonalityState(current, { energy: 42, happiness: 90 });
  const second = updatePersonalityState(current, { energy: 42, happiness: 90 });

  assert.deepEqual(first, second);
});

test("updates accept inclusive lower and upper boundaries", () => {
  const current = createInitialPersonalityState();
  assert.deepEqual(updatePersonalityState(current, {
    energy: 0,
    hunger: 100,
    happiness: 0
  }), { energy: 0, hunger: 100, happiness: 0 });
});

test("updates reject invalid state and invalid change containers", () => {
  assert.throws(() => updatePersonalityState({ ...INITIAL_STATE, energy: -1 }, { energy: 5 }), TypeError);
  assert.throws(() => updatePersonalityState(createInitialPersonalityState(), null), TypeError);
  assert.throws(() => updatePersonalityState(createInitialPersonalityState(), []), TypeError);
});

test("updates reject unknown keys and invalid values", () => {
  const current = createInitialPersonalityState();
  assert.throws(() => updatePersonalityState(current, { mood: "happy" }), TypeError);
  assert.throws(() => updatePersonalityState(current, { energy: "50" }), RangeError);
  assert.throws(() => updatePersonalityState(current, { hunger: -1 }), RangeError);
  assert.throws(() => updatePersonalityState(current, { happiness: 101 }), RangeError);
  assert.throws(() => updatePersonalityState(current, { energy: NaN }), RangeError);
});

test("updates do not mutate the input and return an immutable state", () => {
  const current = createInitialPersonalityState();
  const next = updatePersonalityState(current, { energy: 60 });

  assert.equal(Object.isFrozen(current), true);
  assert.equal(Object.isFrozen(next), true);
  assert.deepEqual(current, INITIAL_STATE);
  assert.throws(() => { next.energy = 10; }, TypeError);
});

test("an empty update returns an equal but independent immutable state", () => {
  const current = createInitialPersonalityState();
  const next = updatePersonalityState(current, {});

  assert.deepEqual(next, current);
  assert.notStrictEqual(next, current);
  assert.equal(Object.isFrozen(next), true);
});

test("state validation rejects accessor and non-enumerable need properties", () => {
  const accessorState = { ...INITIAL_STATE };
  Object.defineProperty(accessorState, "energy", {
    enumerable: true,
    get() { throw new Error("getter must not execute"); }
  });
  assert.equal(isValidPersonalityState(accessorState), false);

  const hiddenState = { ...INITIAL_STATE };
  Object.defineProperty(hiddenState, "energy", {
    enumerable: false,
    value: 80
  });
  assert.equal(isValidPersonalityState(hiddenState), false);
});

test("updates reject accessor and non-enumerable changes instead of silently ignoring them", () => {
  const current = createInitialPersonalityState();
  const hiddenChange = {};
  Object.defineProperty(hiddenChange, "energy", { enumerable: false, value: 10 });
  assert.throws(() => updatePersonalityState(current, hiddenChange), TypeError);

  const accessorChange = {};
  Object.defineProperty(accessorChange, "energy", {
    enumerable: true,
    get() { throw new Error("getter must not execute"); }
  });
  assert.throws(() => updatePersonalityState(current, accessorChange), TypeError);
});
