"use strict";

const SLEEPING_IMAGE = "./assets/dash/sleeping.png";

// Animation artwork is intentionally not listed until real frames exist.
// Add frame paths here when approved artwork is available.
const animationDefinitions = Object.freeze({
  sleep: Object.freeze({
    type: "persistent",
    frames: Object.freeze([SLEEPING_IMAGE]),
    frameDurationMs: 0,
    loop: false
  }),
  idle: Object.freeze({
    type: "persistent",
    frames: Object.freeze([]),
    frameDurationMs: 700,
    loop: true
  }),
  yawn: Object.freeze({
    type: "one-shot",
    frames: Object.freeze([]),
    frameDurationMs: 140,
    loop: false,
    nextState: "idle"
  }),
  stretch: Object.freeze({
    type: "one-shot",
    frames: Object.freeze([]),
    frameDurationMs: 140,
    loop: false,
    nextState: "idle"
  })
});

module.exports = { SLEEPING_IMAGE, animationDefinitions };
