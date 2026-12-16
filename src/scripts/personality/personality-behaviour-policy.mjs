import { isValidPersonalityState } from "./personality-engine.mjs";

const PERSONALITY_BEHAVIOUR_THRESHOLDS = Object.freeze({
  automaticRestEnergy: 25,
  automaticWakeEnergy: 65,
  walkingStart: Object.freeze({
    energy: 50,
    hunger: 55,
    happiness: 55
  }),
  walkingStop: Object.freeze({
    energy: 35,
    hunger: 70,
    happiness: 40
  })
});

function readOptions(options) {
  if (options === null || typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError("Behaviour options must be a plain record");
  }

  const prototype = Object.getPrototypeOf(options);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError("Behaviour options must be a plain record");
  }

  const keys = Reflect.ownKeys(options);
  if (keys.length === 0) return false;
  if (keys.length !== 1 || keys[0] !== "isAutonomousWalking") {
    throw new TypeError("Unknown or unsupported behaviour option");
  }

  const descriptor = Object.getOwnPropertyDescriptor(options, "isAutonomousWalking");
  if (!descriptor || descriptor.enumerable !== true || !Object.hasOwn(descriptor, "value")) {
    throw new TypeError("isAutonomousWalking must be an enumerable data property");
  }
  if (typeof descriptor.value !== "boolean") {
    throw new TypeError("isAutonomousWalking must be a boolean");
  }
  return descriptor.value;
}

function evaluatePersonalityBehaviour(personalityState, options = {}) {
  try {
    if (!isValidPersonalityState(personalityState)) {
      throw new TypeError("A valid personality state is required");
    }
    const isAutonomousWalking = readOptions(options);
    const { energy, hunger, happiness } = personalityState;
    const shouldRest = energy <= PERSONALITY_BEHAVIOUR_THRESHOLDS.automaticRestEnergy;
    const canWake = energy >= PERSONALITY_BEHAVIOUR_THRESHOLDS.automaticWakeEnergy;
    const canStartWalking = !isAutonomousWalking &&
      energy >= PERSONALITY_BEHAVIOUR_THRESHOLDS.walkingStart.energy &&
      hunger <= PERSONALITY_BEHAVIOUR_THRESHOLDS.walkingStart.hunger &&
      happiness >= PERSONALITY_BEHAVIOUR_THRESHOLDS.walkingStart.happiness;
    const shouldStopWalking = isAutonomousWalking && !shouldRest && (
      energy <= PERSONALITY_BEHAVIOUR_THRESHOLDS.walkingStop.energy ||
      hunger >= PERSONALITY_BEHAVIOUR_THRESHOLDS.walkingStop.hunger ||
      happiness <= PERSONALITY_BEHAVIOUR_THRESHOLDS.walkingStop.happiness
    );

    return Object.freeze({ shouldRest, canWake, canStartWalking, shouldStopWalking });
  } catch {
    throw new TypeError("Invalid personality state or behaviour options");
  }
}

export { PERSONALITY_BEHAVIOUR_THRESHOLDS, evaluatePersonalityBehaviour };
