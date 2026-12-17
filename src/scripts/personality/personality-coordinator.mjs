import {
  createInitialPersonalityState,
  isValidPersonalityState
} from "./personality-engine.mjs";
import { advancePersonalityTime } from "./personality-time-calculations.mjs";
import {
  applyFeeding,
  applySuccessfulPetting
} from "./personality-action-calculations.mjs";

const ACTIVITIES = new Set(["awake", "sleeping"]);
const ACTION_TYPES = new Set(["feeding", "successful-petting"]);
const MAX_REMEMBERED_EVENT_IDS = 512;

function isTimestamp(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function readExactDataRecord(value, expectedKeys) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;

  try {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return null;

    const keys = Reflect.ownKeys(value);
    if (keys.length !== expectedKeys.length || !expectedKeys.every((key) => keys.includes(key))) {
      return null;
    }

    const record = Object.create(null);
    for (const key of expectedKeys) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || descriptor.enumerable !== true || !Object.hasOwn(descriptor, "value")) {
        return null;
      }
      record[key] = descriptor.value;
    }
    return record;
  } catch {
    return null;
  }
}

function createPersonalityCoordinator({
  initialTimestamp,
  initialActivity = "sleeping",
  initialState,
  onListenerError = null
} = {}) {
  if (!isTimestamp(initialTimestamp)) {
    throw new RangeError("A finite, non-negative initial monotonic timestamp is required");
  }
  if (!ACTIVITIES.has(initialActivity)) {
    throw new TypeError("Initial activity must be awake or sleeping");
  }
  if (onListenerError !== null && typeof onListenerError !== "function") {
    throw new TypeError("onListenerError must be a function when provided");
  }

  let state;
  if (initialState === undefined) {
    state = createInitialPersonalityState();
  } else {
    let validInitialState = false;
    try {
      validInitialState = isValidPersonalityState(initialState);
    } catch {
      validInitialState = false;
    }
    if (!validInitialState) {
      throw new TypeError("Initial personality state must contain valid energy, hunger, and happiness values");
    }
    state = Object.freeze({
      energy: initialState.energy,
      hunger: initialState.hunger,
      happiness: initialState.happiness
    });
  }
  let activity = initialActivity;
  let lastTimestamp = initialTimestamp;
  let destroyed = false;
  const listeners = new Set();
  const rememberedEventIds = new Set();
  const eventIdOrder = [];

  function assertActive() {
    if (destroyed) throw new Error("Personality coordinator has been destroyed");
  }

  function publish(reason, metadata = null) {
    const publishedState = state;
    const change = Object.freeze({ reason, activity, metadata });
    for (const listener of [...listeners]) {
      if (destroyed) break;
      try {
        listener(publishedState, change);
      } catch (error) {
        try {
          onListenerError?.(error, listener);
        } catch {
          // Error reporting is isolated too; a subscriber cannot break the coordinator.
        }
      }
    }
  }

  function commit(nextState, nextActivity, reason, metadata = null) {
    const stateChanged = nextState.energy !== state.energy ||
      nextState.hunger !== state.hunger ||
      nextState.happiness !== state.happiness;
    const activityChanged = nextActivity !== activity;
    if (!stateChanged && !activityChanged) return false;

    state = nextState;
    activity = nextActivity;
    publish(reason, metadata);
    return true;
  }

  function calculateAt(timestamp) {
    if (!isTimestamp(timestamp)) {
      throw new RangeError("Timestamp must be a finite, non-negative monotonic value");
    }
    if (timestamp < lastTimestamp) {
      throw new RangeError("Timestamp cannot move backwards");
    }
    const elapsed = timestamp - lastTimestamp;
    return {
      timestamp,
      state: elapsed === 0
        ? state
        : advancePersonalityTime(state, elapsed, activity === "sleeping")
    };
  }

  function advanceTo(timestamp) {
    assertActive();
    const next = calculateAt(timestamp);
    lastTimestamp = next.timestamp;
    commit(next.state, activity, "time");
    return state;
  }

  function rebaseTimestamp(timestamp) {
    assertActive();
    if (!isTimestamp(timestamp) || timestamp < lastTimestamp) {
      throw new RangeError("Rebased timestamp must be finite, non-negative, and monotonic");
    }
    lastTimestamp = timestamp;
    return state;
  }

  function setActivity(nextActivity, timestamp) {
    assertActive();
    if (!ACTIVITIES.has(nextActivity)) {
      throw new TypeError("Activity must be awake or sleeping");
    }
    const next = calculateAt(timestamp);
    lastTimestamp = next.timestamp;
    commit(next.state, nextActivity, "activity");
    return state;
  }

  function applyAction(event) {
    assertActive();
    const record = readExactDataRecord(event, ["eventId", "type", "timestamp"]);
    if (!record || typeof record.eventId !== "string" ||
        !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(record.eventId) ||
        !ACTION_TYPES.has(record.type) || !isTimestamp(record.timestamp)) {
      throw new TypeError("Action event must contain a valid eventId, type, and timestamp");
    }
    if (rememberedEventIds.has(record.eventId)) return false;

    // Calculate everything before mutating the clock or live state. Invalid or
    // stale events therefore cannot partially advance the coordinator.
    const next = calculateAt(record.timestamp);
    const actionState = record.type === "feeding"
      ? applyFeeding(next.state)
      : applySuccessfulPetting(next.state);
    const metadata = Object.freeze({
      eventId: record.eventId,
      type: record.type,
      timestamp: record.timestamp
    });

    lastTimestamp = next.timestamp;
    state = actionState;
    rememberedEventIds.add(record.eventId);
    eventIdOrder.push(record.eventId);
    if (eventIdOrder.length > MAX_REMEMBERED_EVENT_IDS) {
      rememberedEventIds.delete(eventIdOrder.shift());
    }
    publish("action", metadata);
    return true;
  }

  function subscribe(listener) {
    assertActive();
    if (typeof listener !== "function") throw new TypeError("A subscriber function is required");
    listeners.add(listener);
    let subscribed = true;
    return () => {
      if (!subscribed) return;
      subscribed = false;
      listeners.delete(listener);
    };
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    listeners.clear();
    rememberedEventIds.clear();
    eventIdOrder.length = 0;
  }

  return Object.freeze({
    getState: () => state,
    getActivity: () => activity,
    advanceTo,
    rebaseTimestamp,
    setActivity,
    applyAction,
    subscribe,
    destroy
  });
}

export { createPersonalityCoordinator };
