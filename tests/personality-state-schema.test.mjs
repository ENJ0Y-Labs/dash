import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  CURRENT_SCHEMA_VERSION,
  createPersonalityStateDocument,
  parsePersonalityStateDocument,
  validatePersonalityStateDocument
} = require("../electron/personality-state-schema.cjs");

const validInput = () => ({
  schemaVersion: CURRENT_SCHEMA_VERSION,
  revision: 12,
  savedAt: "2026-12-16T19:30:00.000Z",
  state: { energy: 80, hunger: 20, happiness: 70 }
});

test("validates and freezes the exact version 1 persistence document", () => {
  const result = validatePersonalityStateDocument(validInput());
  assert.equal(result.status, "valid");
  assert.deepEqual(result.document, {
    schemaVersion: 1,
    revision: 12,
    savedAt: "2026-12-16T19:30:00.000Z",
    state: { energy: 80, hunger: 20, happiness: 70 },
    windowPosition: null
  });
  assert.equal(Object.isFrozen(result.document), true);
  assert.equal(Object.isFrozen(result.document.state), true);
});

test("validates and freezes an optional manually selected window position", () => {
  const result = validatePersonalityStateDocument({
    ...validInput(),
    windowPosition: { x: -1920, y: 140 }
  });
  assert.equal(result.status, "valid");
  assert.deepEqual(result.document.windowPosition, { x: -1920, y: 140 });
  assert.equal(Object.isFrozen(result.document.windowPosition), true);
  assert.equal(validatePersonalityStateDocument({
    ...validInput(),
    windowPosition: null
  }).status, "valid");
});

test("rejects malformed, fractional, unsafe, or extended window positions", () => {
  for (const windowPosition of [
    undefined,
    {},
    { x: 1.5, y: 2 },
    { x: "1", y: 2 },
    { x: 1, y: NaN },
    { x: 1, y: Number.MAX_SAFE_INTEGER + 1 },
    { x: 1_000_001, y: 2 },
    { x: 1, y: 2, displayId: "display-1" }
  ]) {
    assert.equal(validatePersonalityStateDocument({
      ...validInput(),
      windowPosition
    }).status, "invalid");
  }
});

test("round-trips fractional personality values without rounding", () => {
  const document = createPersonalityStateDocument({
    state: { energy: 79.75, hunger: 20.125, happiness: 70.5 },
    revision: 3,
    savedAt: "2026-12-16T19:30:00.000Z"
  });
  const parsed = parsePersonalityStateDocument(JSON.stringify(document));
  assert.equal(parsed.status, "valid");
  assert.deepEqual(parsed.document.state, {
    energy: 79.75,
    hunger: 20.125,
    happiness: 70.5
  });
});

test("rejects missing, extra, and incorrectly typed document fields", () => {
  const valid = validInput();
  for (const candidate of [
    { revision: valid.revision, savedAt: valid.savedAt, state: valid.state },
    { ...valid, extra: true },
    { ...valid, revision: "12" },
    { ...valid, schemaVersion: 0 },
    { ...valid, schemaVersion: 1.5 },
    { ...valid, revision: -1 },
    { ...valid, revision: Number.MAX_SAFE_INTEGER + 1 },
    { ...valid, savedAt: "yesterday" },
    { ...valid, savedAt: "2026-12-16T19:30:00+00:00" },
    { ...valid, state: { ...valid.state, extra: 1 } },
    { ...valid, state: { energy: 80, hunger: 20 } }
  ]) {
    assert.equal(validatePersonalityStateDocument(candidate).status, "invalid");
  }
});

test("rejects need values outside the existing 0-to-100 finite-number contract", () => {
  for (const energy of [-0.01, 100.01, NaN, Infinity, -Infinity, "80", null]) {
    const result = validatePersonalityStateDocument({
      ...validInput(),
      state: { energy, hunger: 20, happiness: 70 }
    });
    assert.equal(result.status, "invalid", String(energy));
  }
  for (const value of [0, 100, 0.001, 99.999]) {
    const result = validatePersonalityStateDocument({
      ...validInput(),
      state: { energy: value, hunger: 20, happiness: 70 }
    });
    assert.equal(result.status, "valid");
  }
});

test("distinguishes a future schema version so callers can preserve it", () => {
  const result = validatePersonalityStateDocument({
    schemaVersion: CURRENT_SCHEMA_VERSION + 1,
    revision: 1,
    savedAt: "2026-12-16T19:30:00.000Z",
    state: { energy: 80, hunger: 20, happiness: 70 },
    futureField: { format: "newer application" }
  });
  assert.deepEqual(result, {
    status: "unsupported-version",
    version: 2,
    future: true
  });
});

test("rejects a zero schema version as malformed metadata", () => {
  const result = validatePersonalityStateDocument({
    ...validInput(),
    schemaVersion: 0
  });
  assert.deepEqual(result, {
    status: "invalid",
    reason: "invalid-schema-version"
  });
});

test("malformed JSON and non-string inputs are rejected without throwing", () => {
  assert.deepEqual(parsePersonalityStateDocument("{"), {
    status: "invalid",
    reason: "malformed-json"
  });
  assert.deepEqual(parsePersonalityStateDocument(null), {
    status: "invalid",
    reason: "serialized-document-must-be-a-string"
  });
});

test("rejects accessor properties without invoking getters", () => {
  const candidate = validInput();
  let getterCalls = 0;
  Object.defineProperty(candidate.state, "energy", {
    enumerable: true,
    get() {
      getterCalls += 1;
      throw new Error("must not execute");
    }
  });
  assert.equal(validatePersonalityStateDocument(candidate).status, "invalid");
  assert.equal(getterCalls, 0);
});

test("document factory rejects invalid snapshots instead of clamping them", () => {
  assert.throws(() => createPersonalityStateDocument({
    state: { energy: 101, hunger: 20, happiness: 70 },
    revision: 1,
    savedAt: "2026-12-16T19:30:00.000Z"
  }), /Cannot create an invalid/);
});
