import { isValidPersonalityState, updatePersonalityState } from "./personality-engine.mjs";

const MILLISECONDS_PER_MINUTE = 60_000;
const HUNGER_INCREASE_PER_MINUTE = 0.5;
const HUNGER_HAPPINESS_THRESHOLD = 80;

function clampNeed(value) {
  return Math.min(100, Math.max(0, value));
}

/**
 * Applies personality changes for elapsed time during which Dash was actively running.
 * The caller must exclude OS-suspended time and rebase its monotonic clock on resume.
 */
function advancePersonalityTime(currentState, activeElapsedMs, isAsleep) {
  if (!isValidPersonalityState(currentState)) {
    throw new TypeError("A valid personality state is required");
  }
  if (typeof activeElapsedMs !== "number" || !Number.isFinite(activeElapsedMs) || activeElapsedMs < 0) {
    throw new RangeError("Active elapsed time must be a finite, non-negative number of milliseconds");
  }
  if (typeof isAsleep !== "boolean") {
    throw new TypeError("Sleep state must be a boolean");
  }

  const elapsedMinutes = activeElapsedMs / MILLISECONDS_PER_MINUTE;
  const energyChange = (isAsleep ? 2 : -1) * elapsedMinutes;
  const hungerChange = HUNGER_INCREASE_PER_MINUTE * elapsedMinutes;
  const minutesAboveHungerThreshold = currentState.hunger >= HUNGER_HAPPINESS_THRESHOLD
    ? elapsedMinutes
    : Math.max(
      0,
      elapsedMinutes - (HUNGER_HAPPINESS_THRESHOLD - currentState.hunger) / HUNGER_INCREASE_PER_MINUTE
    );

  return updatePersonalityState(currentState, {
    energy: clampNeed(currentState.energy + energyChange),
    hunger: clampNeed(currentState.hunger + hungerChange),
    happiness: clampNeed(currentState.happiness - minutesAboveHungerThreshold)
  });
}

export { advancePersonalityTime };
