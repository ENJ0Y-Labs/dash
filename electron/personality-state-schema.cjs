const CURRENT_SCHEMA_VERSION = 1;
const DOCUMENT_KEYS = Object.freeze(["schemaVersion", "revision", "savedAt", "state"]);
const DOCUMENT_KEYS_WITH_POSITION = Object.freeze([...DOCUMENT_KEYS, "windowPosition"]);
const STATE_KEYS = Object.freeze(["energy", "hunger", "happiness"]);
const UTC_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const MAX_WINDOW_POSITION_COORDINATE = 1_000_000;

function readDataRecord(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;

  try {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return null;

    const record = Object.create(null);
    for (const key of Reflect.ownKeys(value)) {
      if (typeof key !== "string") return null;
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || descriptor.enumerable !== true ||
          !Object.hasOwn(descriptor, "value")) {
        return null;
      }
      record[key] = descriptor.value;
    }
    return record;
  } catch {
    return null;
  }
}

function readExactRecord(value, expectedKeys) {
  const record = readDataRecord(value);
  if (!record) return null;
  const keys = Object.keys(record);
  if (keys.length !== expectedKeys.length ||
      !expectedKeys.every((key) => Object.hasOwn(record, key))) {
    return null;
  }
  return record;
}

function isValidNeed(value) {
  return typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= 100;
}

function isValidUtcTimestamp(value) {
  if (typeof value !== "string" || !UTC_TIMESTAMP_PATTERN.test(value)) return false;
  const milliseconds = Date.parse(value);
  return Number.isFinite(milliseconds) && new Date(milliseconds).toISOString() === value;
}

function freezeDocument(record) {
  const state = Object.freeze({
    energy: record.state.energy,
    hunger: record.state.hunger,
    happiness: record.state.happiness
  });
  const windowPosition = record.windowPosition === null || record.windowPosition === undefined
    ? null
    : Object.freeze({ x: record.windowPosition.x, y: record.windowPosition.y });
  return Object.freeze({
    schemaVersion: CURRENT_SCHEMA_VERSION,
    revision: record.revision,
    savedAt: record.savedAt,
    state,
    windowPosition
  });
}

function validatePersonalityStateDocument(value) {
  const header = readDataRecord(value);
  if (!header || !Object.hasOwn(header, "schemaVersion")) {
    return Object.freeze({ status: "invalid", reason: "invalid-document-shape" });
  }

  if (!Number.isSafeInteger(header.schemaVersion) || header.schemaVersion < 1) {
    return Object.freeze({ status: "invalid", reason: "invalid-schema-version" });
  }
  if (header.schemaVersion > CURRENT_SCHEMA_VERSION) {
    return Object.freeze({
      status: "unsupported-version",
      version: header.schemaVersion,
      future: true
    });
  }

  const record = readDataRecord(value);
  if (!record) return Object.freeze({ status: "invalid", reason: "invalid-document-shape" });
  const hasWindowPosition = Object.hasOwn(record, "windowPosition");
  const expectedKeys = hasWindowPosition ? DOCUMENT_KEYS_WITH_POSITION : DOCUMENT_KEYS;
  const actualKeys = Object.keys(record);
  if (actualKeys.length !== expectedKeys.length ||
      !expectedKeys.every((key) => Object.hasOwn(record, key))) {
    return Object.freeze({ status: "invalid", reason: "invalid-document-shape" });
  }
  if (record.schemaVersion !== CURRENT_SCHEMA_VERSION) {
    return Object.freeze({
      status: "unsupported-version",
      version: record.schemaVersion,
      future: false
    });
  }
  if (!Number.isSafeInteger(record.revision) || record.revision < 0) {
    return Object.freeze({ status: "invalid", reason: "invalid-revision" });
  }
  if (!isValidUtcTimestamp(record.savedAt)) {
    return Object.freeze({ status: "invalid", reason: "invalid-saved-at" });
  }

  const state = readExactRecord(record.state, STATE_KEYS);
  if (!state || !STATE_KEYS.every((key) => isValidNeed(state[key]))) {
    return Object.freeze({ status: "invalid", reason: "invalid-personality-state" });
  }

  let windowPosition = null;
  if (hasWindowPosition && record.windowPosition !== null) {
    const position = readExactRecord(record.windowPosition, ["x", "y"]);
    if (!position || !Number.isSafeInteger(position.x) || !Number.isSafeInteger(position.y) ||
        Math.abs(position.x) > MAX_WINDOW_POSITION_COORDINATE ||
        Math.abs(position.y) > MAX_WINDOW_POSITION_COORDINATE) {
      return Object.freeze({ status: "invalid", reason: "invalid-window-position" });
    }
    windowPosition = position;
  }

  return Object.freeze({
    status: "valid",
    document: freezeDocument({ ...record, state, windowPosition })
  });
}

function parsePersonalityStateDocument(serialized) {
  if (typeof serialized !== "string") {
    return Object.freeze({ status: "invalid", reason: "serialized-document-must-be-a-string" });
  }

  let value;
  try {
    value = JSON.parse(serialized);
  } catch {
    return Object.freeze({ status: "invalid", reason: "malformed-json" });
  }
  return validatePersonalityStateDocument(value);
}

function createPersonalityStateDocument({ state, revision, savedAt, windowPosition = null } = {}) {
  const result = validatePersonalityStateDocument({
    schemaVersion: CURRENT_SCHEMA_VERSION,
    revision,
    savedAt,
    state,
    windowPosition
  });
  if (result.status !== "valid") {
    throw new TypeError("Cannot create an invalid personality state document: " + result.reason);
  }
  return result.document;
}

module.exports = {
  CURRENT_SCHEMA_VERSION,
  createPersonalityStateDocument,
  parsePersonalityStateDocument,
  validatePersonalityStateDocument
};
