const INITIAL_PERSONALITY_VALUES = Object.freeze({
  energy: 80,
  hunger: 20,
  happiness: 70
});

const NEED_KEYS = Object.freeze(Object.keys(INITIAL_PERSONALITY_VALUES));

function isPlainRecord(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }

  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isValidNeedValue(value) {
  return typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= 100;
}

function hasExactNeedKeys(value) {
  if (!isPlainRecord(value)) return false;

  const keys = Reflect.ownKeys(value);
  if (keys.length !== NEED_KEYS.length ||
      !NEED_KEYS.every((key) => Object.hasOwn(value, key))) {
    return false;
  }

  return NEED_KEYS.every((key) => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return descriptor?.enumerable === true && Object.hasOwn(descriptor, "value");
  });
}

function isValidPersonalityState(state) {
  return hasExactNeedKeys(state) &&
    NEED_KEYS.every((key) => isValidNeedValue(state[key]));
}

function createInitialPersonalityState() {
  return Object.freeze({ ...INITIAL_PERSONALITY_VALUES });
}

function updatePersonalityState(currentState, changes) {
  if (!isValidPersonalityState(currentState)) {
    throw new TypeError("A valid personality state is required");
  }
  if (!isPlainRecord(changes)) {
    throw new TypeError("Personality changes must be a plain object");
  }

  const changeKeys = Reflect.ownKeys(changes);
  for (const key of changeKeys) {
    if (!NEED_KEYS.includes(key)) {
      throw new TypeError(`Unknown personality need: ${String(key)}`);
    }

    const descriptor = Object.getOwnPropertyDescriptor(changes, key);
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) {
      throw new TypeError(`${key} must be an enumerable data property`);
    }
    if (!isValidNeedValue(descriptor.value)) {
      throw new RangeError(`${key} must be a finite number between 0 and 100`);
    }
  }

  return Object.freeze({
    ...currentState,
    ...Object.fromEntries(changeKeys.map((key) => [key, changes[key]]))
  });
}

export {
  createInitialPersonalityState,
  isValidNeedValue,
  isValidPersonalityState,
  updatePersonalityState
};
