const SLEEPING_IMAGE = "./assets/dash/sleeping.png";

function numberedFrames(directory, prefix, count) {
  return Object.freeze(Array.from(
    { length: count },
    (_, index) => `./assets/dash/${directory}/${prefix}_${String(index + 1).padStart(2, "0")}.png`
  ));
}

const animationDefinitions = Object.freeze({
  sleep: Object.freeze({
    type: "persistent",
    frames: numberedFrames("sleeping", "sleep", 4),
    frameDurationMs: 900,
    loop: true
  }),
  idle: Object.freeze({
    type: "persistent",
    frames: numberedFrames("idle", "idle", 6),
    frameDurationMs: 700,
    loop: true
  }),
  walk: Object.freeze({
    type: "persistent",
    frames: numberedFrames("walking", "walk", 8),
    frameDurationMs: 120,
    loop: true
  }),
  yawn: Object.freeze({
    type: "one-shot",
    frames: numberedFrames("yawning", "yawn", 6),
    frameDurationMs: 140,
    loop: false,
    nextState: "wakeStretch"
  }),
  wakeStretch: Object.freeze({
    type: "one-shot",
    frames: numberedFrames("stretching", "stretch", 7),
    frameDurationMs: 140,
    loop: false,
    nextState: "idle"
  }),
  sleepStretch: Object.freeze({
    type: "one-shot",
    frames: numberedFrames("stretching", "stretch", 7),
    frameDurationMs: 140,
    loop: false,
    nextState: "sleep"
  }),
  stretch: Object.freeze({
    type: "one-shot",
    frames: numberedFrames("stretching", "stretch", 7),
    frameDurationMs: 140,
    loop: false,
    nextState: "idle"
  })
});

export { SLEEPING_IMAGE, animationDefinitions };
