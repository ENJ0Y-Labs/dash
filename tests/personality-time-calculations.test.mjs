import test from "node:test";
import assert from "node:assert/strict";
import { createInitialPersonalityState } from "../src/scripts/personality/personality-engine.mjs";
import { advancePersonalityTime } from "../src/scripts/personality/personality-time-calculations.mjs";

const MINUTE = 60_000;
const closeTo = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-10, `${actual} should be close to ${expected}`);
const state = (overrides = {}) => Object.freeze({ energy: 80, hunger: 20, happiness: 70, ...overrides });

test("awake time decreases energy and increases hunger at the approved continuous rates", () => {
  assert.deepEqual(advancePersonalityTime(createInitialPersonalityState(), 5 * MINUTE, false), {
    energy: 75, hunger: 22.5, happiness: 70
  });
});

test("asleep time restores energy while hunger continues to increase", () => {
  assert.deepEqual(advancePersonalityTime(createInitialPersonalityState(), 3 * MINUTE, true), {
    energy: 86, hunger: 21.5, happiness: 70
  });
});

test("fractional elapsed minutes produce fractional changes without rounding", () => {
  const next = advancePersonalityTime(createInitialPersonalityState(), 30_000, false);
  closeTo(next.energy, 79.5);
  closeTo(next.hunger, 20.25);
  closeTo(next.happiness, 70);
});

test("happiness does not decrease before hunger reaches the threshold", () => {
  const next = advancePersonalityTime(state({ hunger: 79 }), 2 * MINUTE, false);
  assert.equal(next.hunger, 80);
  assert.equal(next.happiness, 70);
});

test("happiness decreases only during the final two minutes when hunger crosses 80 from 79 over four minutes", () => {
  const next = advancePersonalityTime(state({ hunger: 79, happiness: 70 }), 4 * MINUTE, false);
  assert.equal(next.hunger, 81);
  assert.equal(next.happiness, 68);
});

test("happiness decreases only for the portion of time after the exact threshold crossing", () => {
  const next = advancePersonalityTime(state({ hunger: 79.5 }), 2 * MINUTE, false);
  assert.equal(next.hunger, 80.5);
  assert.equal(next.happiness, 69);
});

test("happiness decreases for the full elapsed duration when hunger starts at or above threshold", () => {
  const next = advancePersonalityTime(state({ hunger: 80 }), 90_000, false);
  assert.equal(next.hunger, 80.75);
  assert.equal(next.happiness, 68.5);
});

test("hunger remains capped while happiness continues declining above the threshold", () => {
  const next = advancePersonalityTime(state({ hunger: 99.5 }), 2 * MINUTE, false);
  assert.equal(next.hunger, 100);
  assert.equal(next.happiness, 68);
});

test("all personality needs remain within their inclusive bounds", () => {
  assert.deepEqual(advancePersonalityTime(state({ energy: 1, hunger: 99, happiness: 0 }), 10 * MINUTE, false), {
    energy: 0, hunger: 100, happiness: 0
  });
  assert.deepEqual(advancePersonalityTime(state({ energy: 99, hunger: 100, happiness: 100 }), 10 * MINUTE, true), {
    energy: 100, hunger: 100, happiness: 90
  });
});

test("zero elapsed time preserves values in a new immutable state", () => {
  const current = createInitialPersonalityState();
  const next = advancePersonalityTime(current, 0, false);
  assert.deepEqual(next, current);
  assert.notStrictEqual(next, current);
  assert.equal(Object.isFrozen(next), true);
  assert.equal(Object.isFrozen(current), true);
});

test("invalid elapsed time, sleep state and personality state are rejected", () => {
  const current = createInitialPersonalityState();
  for (const elapsed of [-1, NaN, Infinity, -Infinity, "60000", null]) {
    assert.throws(() => advancePersonalityTime(current, elapsed, false), RangeError);
  }
  for (const asleep of [0, 1, "true", null, undefined]) {
    assert.throws(() => advancePersonalityTime(current, MINUTE, asleep), TypeError);
  }
  assert.throws(() => advancePersonalityTime({ ...current, energy: 101 }, MINUTE, false), TypeError);
});
