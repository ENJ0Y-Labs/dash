import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SLEEPING_IMAGE, animationDefinitions } from "../src/scripts/animation/animation-definitions.mjs";
import { createAnimationController } from "../src/scripts/animation/animation-controller.mjs";
import { createCharacterRenderer, DEFAULT_FALLBACK, isSafeAssetPath } from "../src/scripts/animation/character-renderer.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const assetRoot = path.join(repoRoot, "src", "assets", "dash");

class FakeScheduler {
  constructor() { this.nextId = 1; this.jobs = new Map(); }
  setTimeout(callback, delay) {
    const id = this.nextId++;
    this.jobs.set(id, { callback, delay });
    return id;
  }
  clearTimeout(id) { this.jobs.delete(id); }
  runNext() {
    const next = this.jobs.entries().next().value;
    assert.ok(next, "expected a scheduled timer");
    const [id, job] = next;
    this.jobs.delete(id);
    job.callback();
    return job.delay;
  }
  get activeCount() { return this.jobs.size; }
}

function makeController() {
  const scheduler = new FakeScheduler();
  const frames = [];
  const controller = createAnimationController({
    definitions: animationDefinitions,
    scheduler,
    onFrame: (frame, state) => frames.push({ frame, state })
  });
  return { controller, scheduler, frames };
}

class FakeImage {
  constructor(failPaths = new Set()) {
    this.failPaths = failPaths;
    this.naturalWidth = 0;
    this.onload = null;
    this.onerror = null;
  }
  set src(value) {
    this.requestedPath = value;
    queueMicrotask(() => {
      if (this.failPaths.has(value)) this.onerror?.();
      else {
        this.naturalWidth = 256;
        this.onload?.();
      }
    });
  }
}

function makeImageElement() {
  return {
    attributes: {},
    hidden: false,
    onerror: null,
    onload: null,
    setAttribute(name, value) { this.attributes[name] = value; },
    removeAttribute(name) { delete this.attributes[name]; }
  };
}

const expectedFrames = {
  idle: Array.from({ length: 6 }, (_, i) => `./assets/dash/idle/idle_${String(i + 1).padStart(2, "0")}.png`),
  sleep: Array.from({ length: 4 }, (_, i) => `./assets/dash/sleeping/sleep_${String(i + 1).padStart(2, "0")}.png`),
  yawn: Array.from({ length: 6 }, (_, i) => `./assets/dash/yawning/yawn_${String(i + 1).padStart(2, "0")}.png`),
  stretch: Array.from({ length: 7 }, (_, i) => `./assets/dash/stretching/stretch_${String(i + 1).padStart(2, "0")}.png`),
  walk: Array.from({ length: 8 }, (_, i) => `./assets/dash/walking/walk_${String(i + 1).padStart(2, "0")}.png`)
};

test("production definitions map seven interaction states to the five ordered asset sequences", () => {
  assert.equal(SLEEPING_IMAGE, "./assets/dash/sleeping.png");
  for (const [state, paths] of Object.entries(expectedFrames)) {
    assert.deepEqual(animationDefinitions[state].frames, paths);
  }
  assert.equal(animationDefinitions.idle.frames.length, 6);
  assert.equal(animationDefinitions.sleep.frames.length, 4);
  assert.equal(animationDefinitions.yawn.frames.length, 6);
  assert.equal(animationDefinitions.stretch.frames.length, 7);
  assert.deepEqual(animationDefinitions.wakeStretch.frames, expectedFrames.stretch);
  assert.deepEqual(animationDefinitions.sleepStretch.frames, expectedFrames.stretch);
  assert.equal(animationDefinitions.yawn.nextState, "wakeStretch");
  assert.equal(animationDefinitions.wakeStretch.nextState, "idle");
  assert.equal(animationDefinitions.sleepStretch.nextState, "sleep");
  assert.equal(animationDefinitions.stretch.nextState, "idle");
  assert.equal(animationDefinitions.walk.frames.length, 8);
  assert.equal(animationDefinitions.walk.frameDurationMs, 120);
  assert.equal(Object.values(expectedFrames).flat().length, 31);
});

test("all 31 expected PNG files exist, decode as PNGs and retain transparent backgrounds", async () => {
  const allDimensions = new Map();
  let frameCount = 0;

  for (const [state, paths] of Object.entries(expectedFrames)) {
    const dimensions = new Set();
    for (const relativePath of paths) {
      const filePath = path.join(assetRoot, relativePath.replace("./assets/dash/", ""));
      const bytes = await readFile(filePath);
      assert.deepEqual(bytes.subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
      const width = bytes.readUInt32BE(16);
      const height = bytes.readUInt32BE(20);
      const colorType = bytes[25];
      assert.ok(width > 0 && height > 0, relativePath + " has invalid dimensions");

      let hasTransparency = colorType === 4 || colorType === 6;
      let offset = 8;
      while (offset + 12 <= bytes.length) {
        const chunkLength = bytes.readUInt32BE(offset);
        const chunkType = bytes.toString("ascii", offset + 4, offset + 8);
        if (chunkType === "tRNS") hasTransparency = true;
        offset += 12 + chunkLength;
        if (chunkType === "IEND") break;
      }
      assert.equal(hasTransparency, true, relativePath + " must preserve transparency");
      dimensions.add(width + "x" + height);
      frameCount += 1;
    }
    assert.equal(dimensions.size, 1, state + " frames must have consistent dimensions");
    allDimensions.set(state, [...dimensions][0]);
  }

  assert.equal(frameCount, 31);
  const idleFiles = (await readdir(path.join(assetRoot, "idle"))).filter((name) => name.endsWith(".png"));
  const stretchFiles = (await readdir(path.join(assetRoot, "stretching"))).filter((name) => name.endsWith(".png"));
  const walkFiles = (await readdir(path.join(assetRoot, "walking"))).filter((name) => name.endsWith(".png"));
  assert.deepEqual(idleFiles.sort(), expectedFrames.idle.map((p) => path.basename(p)).sort());
  assert.deepEqual(stretchFiles.sort(), expectedFrames.stretch.map((p) => path.basename(p)).sort());
  assert.deepEqual(walkFiles.sort(), expectedFrames.walk.map((p) => path.basename(p)).sort());
});

test("sleep starts immediately and loops through its four frames", () => {
  const { controller, scheduler, frames } = makeController();
  assert.equal(controller.getCurrentState(), "sleep");
  assert.equal(controller.isPlayingOneShot(), false);
  assert.equal(frames[0].frame, expectedFrames.sleep[0]);
  for (let i = 0; i < 4; i += 1) scheduler.runNext();
  assert.deepEqual(frames.slice(0, 5).map((item) => item.frame), [
    ...expectedFrames.sleep, expectedFrames.sleep[0]
  ]);
  assert.equal(scheduler.activeCount, 1);
  controller.destroy();
});

test("idle loops continuously through all six frames at a consistent interval", () => {
  const { controller, scheduler, frames } = makeController();
  assert.equal(controller.requestState("idle"), true);
  for (let i = 0; i < 7; i += 1) {
    assert.equal(scheduler.runNext(), animationDefinitions.idle.frameDurationMs);
  }
  assert.deepEqual(frames.slice(1).map((item) => item.frame), [
    ...expectedFrames.idle, expectedFrames.idle[0], expectedFrames.idle[1]
  ]);
  assert.equal(scheduler.activeCount, 1);
  controller.destroy();
});

test("walking loops through all eight frames in filename order", () => {
  const { controller, scheduler, frames } = makeController();
  assert.equal(controller.requestState("walk"), true);
  for (let i = 0; i < 9; i += 1) {
    assert.equal(scheduler.runNext(), animationDefinitions.walk.frameDurationMs);
  }
  assert.deepEqual(frames.slice(1).map((item) => item.frame), [
    ...expectedFrames.walk, expectedFrames.walk[0], expectedFrames.walk[1]
  ]);
  assert.equal(controller.getCurrentState(), "walk");
  controller.destroy();
});

test("yawn plays six frames then chains into stretch and idle", () => {
  const { controller, scheduler, frames } = makeController();
  assert.equal(controller.playOnce("yawn"), true);
  assert.equal(controller.isPlayingOneShot(), true);
  for (let i = 0; i < 6; i += 1) scheduler.runNext();
  assert.equal(controller.getCurrentState(), "wakeStretch");
  assert.equal(controller.isPlayingOneShot(), true);
  assert.deepEqual(frames.slice(1, 7).map((item) => item.frame), expectedFrames.yawn);
  assert.equal(frames.at(-1).frame, expectedFrames.stretch[0]);
  for (let i = 0; i < 7; i += 1) scheduler.runNext();
  assert.equal(controller.getCurrentState(), "idle");
  assert.equal(controller.isPlayingOneShot(), false);
  assert.equal(frames.at(-1).frame, expectedFrames.idle[0]);
  assert.equal(scheduler.activeCount, 1);
  controller.destroy();
});

test("stretch plays exactly seven frames once and returns to idle", () => {
  const { controller, scheduler, frames } = makeController();
  assert.equal(controller.playOnce("stretch"), true);
  for (let i = 0; i < 7; i += 1) scheduler.runNext();
  assert.equal(controller.getCurrentState(), "idle");
  assert.deepEqual(frames.slice(1, 8).map((item) => item.frame), expectedFrames.stretch);
  assert.equal(frames.at(-1).frame, expectedFrames.idle[0]);
  controller.destroy();
});

test("animation pause and resume suspend timers without losing the current state", () => {
  const { controller, scheduler, frames } = makeController();
  controller.requestState("walk");
  const count = frames.length;
  assert.equal(controller.pause(), true);
  assert.equal(scheduler.activeCount, 0);
  assert.equal(controller.pause(), false);
  assert.equal(controller.resume(), true);
  assert.equal(scheduler.activeCount, 1);
  scheduler.runNext();
  assert.equal(frames.length, count + 1);
  controller.destroy();
});

test("state changes are reported once for transitions and one-shot completion", () => {
  const states = [];
  const scheduler = new FakeScheduler();
  const controller = createAnimationController({
    definitions: animationDefinitions,
    scheduler,
    onFrame() {},
    onStateChange: (state, previous) => states.push({ state, previous })
  });
  controller.requestState("walk");
  controller.playOnce("yawn");
  for (let i = 0; i < 6; i += 1) scheduler.runNext();
  for (let i = 0; i < 7; i += 1) scheduler.runNext();
  assert.deepEqual(states, [
    { state: "sleep", previous: null },
    { state: "walk", previous: "sleep" },
    { state: "yawn", previous: "walk" },
    { state: "wakeStretch", previous: "yawn" },
    { state: "idle", previous: "wakeStretch" }
  ]);
  controller.destroy();
});

test("one-shot animations cannot overlap and stale callbacks cannot replace newer frames", () => {
  const { controller, scheduler, frames } = makeController();
  assert.equal(controller.playOnce("yawn"), true);
  assert.equal(controller.playOnce("stretch"), false);
  assert.equal(controller.requestState("sleep"), false);
  const frameCount = frames.length;
  controller.requestState("sleep");
  assert.equal(frames.length, frameCount);
  controller.destroy();
  assert.equal(scheduler.activeCount, 0);
});

test("missing or invalid definitions are rejected without crashing playback", () => {
  const { controller, scheduler } = makeController();
  assert.equal(controller.requestState("not-a-state"), false);
  assert.equal(controller.playOnce("sleep"), false);
  controller.destroy();
  assert.equal(scheduler.activeCount, 0);
});

test("asset path validation rejects traversal and non-local URLs", () => {
  assert.equal(isSafeAssetPath("./assets/dash/idle/idle_01.png"), true);
  for (const value of [
    "../package.json",
    "./assets/dash/../../package.json",
    "https://example.com/cat.png",
    "data:image/png;base64,abc",
    "./assets/dash\\idle\\idle_01.png",
    "./assets/dash/idle/idle_01.png?remote=1"
  ]) assert.equal(isSafeAssetPath(value), false, value);
});

test("renderer preloads frames and changes the visible image only after decoding", async () => {
  const element = makeImageElement();
  element.attributes.src = DEFAULT_FALLBACK;
  const renderer = createCharacterRenderer(element, { imageFactory: () => new FakeImage() });
  const target = expectedFrames.idle[0];
  renderer.showFrame(target);
  assert.equal(element.attributes.src, DEFAULT_FALLBACK);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(element.attributes.src, target);
  assert.equal(element.hidden, false);
  renderer.destroy();
});

test("renderer falls back safely when a frame or the fallback asset fails", async () => {
  const element = makeImageElement();
  const failing = new Set([expectedFrames.yawn[0]]);
  const renderer = createCharacterRenderer(element, {
    imageFactory: () => new FakeImage(failing)
  });
  renderer.showFrame(expectedFrames.yawn[0]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(element.attributes.src, DEFAULT_FALLBACK);
  renderer.destroy();

  const failedFallbackElement = makeImageElement();
  const failedFallbackRenderer = createCharacterRenderer(failedFallbackElement, {
    imageFactory: () => new FakeImage(new Set([DEFAULT_FALLBACK]))
  });
  failedFallbackRenderer.showFrame(null);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(failedFallbackElement.hidden, true);
  assert.equal("src" in failedFallbackElement.attributes, false);
  failedFallbackRenderer.destroy();
});

test("renderer ignores stale preload completions and cleans up safely", async () => {
  const element = makeImageElement();
  const renderer = createCharacterRenderer(element, { imageFactory: () => new FakeImage() });
  renderer.showFrame(expectedFrames.idle[0]);
  renderer.showFrame(expectedFrames.idle[1]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(element.attributes.src, expectedFrames.idle[1]);
  renderer.destroy();
  assert.equal(element.onerror, null);
  assert.equal(element.onload, null);
  renderer.showFrame(expectedFrames.idle[2]);
  assert.equal(element.attributes.src, expectedFrames.idle[1]);
});

test("preloadFrames warms every approved local frame and reports failures", async () => {
  const element = makeImageElement();
  const renderer = createCharacterRenderer(element, { imageFactory: () => new FakeImage() });
  assert.equal(await renderer.preloadFrames(Object.values(expectedFrames).flat()), true);
  renderer.destroy();

  const failingRenderer = createCharacterRenderer(makeImageElement(), {
    imageFactory: () => new FakeImage(new Set([expectedFrames.stretch[0]]))
  });
  assert.equal(await failingRenderer.preloadFrames(expectedFrames.stretch), false);
  failingRenderer.destroy();
});
