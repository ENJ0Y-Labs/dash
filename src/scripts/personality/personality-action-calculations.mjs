import { isValidPersonalityState, updatePersonalityState } from "./personality-engine.mjs";

/**
 * Applies the approved hunger reduction for a successful feeding action.
 */
function applyFeeding(currentState) {
  if (!isValidPersonalityState(currentState)) {
    throw new TypeError("A valid personality state is required");
  }

  return updatePersonalityState(currentState, {
    hunger: Math.max(0, currentState.hunger - 30)
  });
}

/**
 * Applies the approved happiness increase for a successful petting action.
 */
function applySuccessfulPetting(currentState) {
  if (!isValidPersonalityState(currentState)) {
    throw new TypeError("A valid personality state is required");
  }

  return updatePersonalityState(currentState, {
    happiness: Math.min(100, currentState.happiness + 5)
  });
}

export { applyFeeding, applySuccessfulPetting };
