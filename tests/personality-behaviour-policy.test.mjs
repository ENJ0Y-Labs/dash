import test from "node:test";
import assert from "node:assert/strict";
import {
  PERSONALITY_BEHAVIOUR_THRESHOLDS,
  evaluatePersonalityBehaviour
} from "../src/scripts/personality/personality-behaviour-policy.mjs";

const state = (overrides = {}) => ({ energy: 80, hunger: 20, happiness: 70, ...overrides });
const evaluate = (overrides = {}, options) => evaluatePersonalityBehaviour(state(overrides), options);

test("rest and wake thresholds include their exact boundaries", () => {
  assert.equal(evaluate({ energy: 25 }).shouldRest, true);
  assert.equal(evaluate({ energy: 24.99 }).shouldRest, true);
  assert.equal(evaluate({ energy: 25.01 }).shouldRest, false);
  assert.equal(evaluate({ energy: 65 }).canWake, true);
  assert.equal(evaluate({ energy: 65.01 }).canWake, true);
  assert.equal(evaluate({ energy: 64.99 }).canWake, false);
});

test("walking starts only when all three inclusive thresholds are satisfied", () => {
  assert.equal(evaluate({ energy: 50, hunger: 55, happiness: 55 }).canStartWalking, true);
  assert.equal(evaluate({ energy: 49.99, hunger: 55, happiness: 55 }).canStartWalking, false);
  assert.equal(evaluate({ energy: 50, hunger: 55.01, happiness: 55 }).canStartWalking, false);
  assert.equal(evaluate({ energy: 50, hunger: 55, happiness: 54.99 }).canStartWalking, false);
});

test("each walking-start restriction independently prevents starting", () => {
  const baseline = { energy: 80, hunger: 20, happiness: 70 };
  for (const change of [{ energy: 49 }, { hunger: 56 }, { happiness: 54 }]) {
    assert.equal(evaluate({ ...baseline, ...change }).canStartWalking, false);
  }
});

test("walking stop thresholds include each exact boundary", () => {
  assert.equal(evaluate({ energy: 35 }, { isAutonomousWalking: true }).shouldStopWalking, true);
  assert.equal(evaluate({ hunger: 70 }, { isAutonomousWalking: true }).shouldStopWalking, true);
  assert.equal(evaluate({ happiness: 40 }, { isAutonomousWalking: true }).shouldStopWalking, true);
  assert.equal(evaluate({ energy: 35.01 }, { isAutonomousWalking: true }).shouldStopWalking, false);
  assert.equal(evaluate({ hunger: 69.99 }, { isAutonomousWalking: true }).shouldStopWalking, false);
  assert.equal(evaluate({ happiness: 40.01 }, { isAutonomousWalking: true }).shouldStopWalking, false);
});

test("any one walking-stop condition is sufficient", () => {
  for (const change of [{ energy: 35 }, { hunger: 70 }, { happiness: 40 }]) {
    assert.equal(evaluate(change, { isAutonomousWalking: true }).shouldStopWalking, true);
  }
  assert.equal(evaluate({ energy: 36, hunger: 69, happiness: 41 }, { isAutonomousWalking: true }).shouldStopWalking, false);
});

test("hysteresis gaps do not trigger starts or ordinary stops", () => {
  const gaps = [
    { energy: 36, hunger: 20, happiness: 70 },
    { energy: 49, hunger: 20, happiness: 70 },
    { energy: 80, hunger: 56, happiness: 70 },
    { energy: 80, hunger: 69, happiness: 70 },
    { energy: 80, hunger: 20, happiness: 41 },
    { energy: 80, hunger: 20, happiness: 54 }
  ];
  for (const value of gaps) {
    assert.equal(evaluatePersonalityBehaviour(value).canStartWalking, false);
    assert.equal(evaluatePersonalityBehaviour(value, { isAutonomousWalking: true }).shouldStopWalking, false);
  }
});

test("autonomous walking context suppresses duplicate starts and enables stop evaluation", () => {
  assert.equal(evaluate({}, { isAutonomousWalking: false }).canStartWalking, true);
  assert.equal(evaluate({}, { isAutonomousWalking: true }).canStartWalking, false);
  assert.equal(evaluate({ hunger: 70 }, { isAutonomousWalking: true }).shouldStopWalking, true);
  assert.equal(evaluate({ hunger: 70 }).shouldStopWalking, false);
});

test("critical rest takes precedence over ordinary walking-stop recommendations", () => {
  const result = evaluate({ energy: 25, hunger: 90, happiness: 10 }, { isAutonomousWalking: true });
  assert.equal(result.shouldRest, true);
  assert.equal(result.shouldStopWalking, false);
});

test("wake and walking eligibility can both be true", () => {
  const result = evaluate({ energy: 80, hunger: 20, happiness: 70 });
  assert.equal(result.canWake, true);
  assert.equal(result.canStartWalking, true);
});

test("invalid personality states are rejected with TypeError", () => {
  const invalid = [
    null, undefined, [], {}, { energy: 80, hunger: 20 },
    { energy: 80, hunger: 20, happiness: 70, extra: true },
    { energy: "80", hunger: 20, happiness: 70 },
    { energy: -0.01, hunger: 20, happiness: 70 },
    { energy: 100.01, hunger: 20, happiness: 70 },
    { energy: NaN, hunger: 20, happiness: 70 },
    { energy: Infinity, hunger: 20, happiness: 70 },
    { energy: -Infinity, hunger: 20, happiness: 70 },
    new (class State { constructor() { Object.assign(this, state()); } })()
  ];
  const symbolState = state(); symbolState[Symbol("extra")] = true; invalid.push(symbolState);
  const hiddenState = state(); Object.defineProperty(hiddenState, "energy", { enumerable: false, value: 80 }); invalid.push(hiddenState);
  invalid.push(Object.assign(Object.create({ inherited: true }), state()));
  for (const value of invalid) assert.throws(() => evaluatePersonalityBehaviour(value), TypeError);
});

test("frozen and null-prototype personality records are accepted", () => {
  assert.equal(evaluatePersonalityBehaviour(Object.freeze(state())).canStartWalking, true);
  const nullPrototypeState = Object.assign(Object.create(null), state());
  assert.equal(evaluatePersonalityBehaviour(nullPrototypeState).canStartWalking, true);
});

test("accessor state properties are rejected without executing getters", () => {
  let calls = 0;
  const value = state();
  Object.defineProperty(value, "energy", { enumerable: true, get() { calls++; throw new Error("getter ran"); } });
  assert.throws(() => evaluatePersonalityBehaviour(value), TypeError);
  assert.equal(calls, 0);
});

test("throwing Proxy traps are converted to TypeError", () => {
  const value = new Proxy(state(), { getPrototypeOf() { throw new Error("trap"); } });
  assert.throws(() => evaluatePersonalityBehaviour(value), TypeError);
});

test("options default to an empty record and accept only a boolean walking context", () => {
  assert.equal(evaluate().canStartWalking, true);
  assert.equal(evaluate({}, {}).canStartWalking, true);
  assert.equal(evaluate({}, { isAutonomousWalking: false }).canStartWalking, true);
  assert.equal(evaluate({}, { isAutonomousWalking: true }).canStartWalking, false);
});

test("invalid options are rejected", () => {
  const invalid = [null, [], "options", 1, { isAutonomousWalking: "true" }, { manualOverrideActive: true }, { isAutonomousWalking: false, extra: true }, new (class Options {})()];
  const symbolOptions = {}; symbolOptions[Symbol("extra")] = true; invalid.push(symbolOptions);
  const hiddenOptions = {}; Object.defineProperty(hiddenOptions, "isAutonomousWalking", { value: false }); invalid.push(hiddenOptions);
  invalid.push(Object.assign(Object.create({ inherited: true }), { isAutonomousWalking: false }));
  for (const value of invalid) assert.throws(() => evaluate({}, value), TypeError);
});

test("option accessors are rejected without executing getters", () => {
  let calls = 0;
  const options = Object.defineProperty({}, "isAutonomousWalking", { enumerable: true, get() { calls++; throw new Error("getter ran"); } });
  assert.throws(() => evaluate({}, options), TypeError);
  assert.equal(calls, 0);
});

test("throwing Proxy option traps are converted to TypeError", () => {
  const options = new Proxy({}, { ownKeys() { throw new Error("trap"); } });
  assert.throws(() => evaluate({}, options), TypeError);
});

test("evaluation does not mutate its input", () => {
  const value = state({ energy: 50, hunger: 55, happiness: 55 });
  const before = { ...value };
  evaluatePersonalityBehaviour(value);
  assert.deepEqual(value, before);
});

test("results and every threshold level are frozen", () => {
  const result = evaluate();
  assert.equal(Object.isFrozen(result), true);
  assert.deepEqual(Object.keys(result), ["shouldRest", "canWake", "canStartWalking", "shouldStopWalking"]);
  assert.equal(Object.isFrozen(PERSONALITY_BEHAVIOUR_THRESHOLDS), true);
  assert.equal(Object.isFrozen(PERSONALITY_BEHAVIOUR_THRESHOLDS.walkingStart), true);
  assert.equal(Object.isFrozen(PERSONALITY_BEHAVIOUR_THRESHOLDS.walkingStop), true);
});

test("evaluation is deterministic for repeated and equivalent inputs", () => {
  const input = state({ energy: 50, hunger: 55, happiness: 55 });
  assert.deepEqual(evaluatePersonalityBehaviour(input), evaluatePersonalityBehaviour(input));
  assert.deepEqual(evaluatePersonalityBehaviour(input), evaluatePersonalityBehaviour({ ...input }));
});
