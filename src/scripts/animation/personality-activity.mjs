const STABLE_ANIMATION_ACTIVITIES = Object.freeze({
  sleep: "sleeping",
  idle: "awake",
  walk: "awake"
});

function getPersonalityActivityForAnimationState(animationState) {
  return Object.hasOwn(STABLE_ANIMATION_ACTIVITIES, animationState)
    ? STABLE_ANIMATION_ACTIVITIES[animationState]
    : null;
}

export { getPersonalityActivityForAnimationState };
