import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createPersonalityPersistence } = require("../electron/personality-persistence.cjs");
const defaults = Object.freeze({ energy: 80, hunger: 20, happiness: 70 });
const timestamp = "2026-12-17T06:00:00.000Z";

async function createHarness(options = {}) {
  const userDataPath = await fs.mkdtemp(path.join(os.tmpdir(), "dash-personality-"));
  const errors = [];
  const service = createPersonalityPersistence({
    userDataPath,
    defaultState: defaults,
    now: () => timestamp,
    logger: { error: (_message, error) => errors.push(error?.message ?? String(error)) },
    ...options
  });
  return {
    userDataPath,
    service,
    errors,
    async cleanup() { await fs.rm(userDataPath, { recursive: true, force: true }); }
  };
}

test("missing storage returns safe defaults without failing startup", async () => {
  const harness = await createHarness();
  try {
    const loaded = await harness.service.load();
    assert.equal(loaded.status, "missing");
    assert.equal(loaded.writable, true);
    assert.deepEqual(loaded.state, defaults);
  } finally {
    await harness.cleanup();
  }
});

test("concurrent startup requests share the same completed load result", async () => {
  const harness = await createHarness();
  try {
    const [first, second] = await Promise.all([
      harness.service.load(),
      harness.service.load()
    ]);
    assert.deepEqual(first, second);
    assert.equal(first.status, "missing");
  } finally {
    await harness.cleanup();
  }
});

test("saves and reloads the exact personality snapshot across service instances", async () => {
  const harness = await createHarness();
  try {
    await harness.service.load();
    const saved = await harness.service.save({ energy: 79.5, hunger: 20.25, happiness: 74.75 });
    assert.deepEqual(saved, { status: "saved", revision: 1 });

    const serialized = await fs.readFile(path.join(harness.userDataPath, "personality-state.json"), "utf8");
    const document = JSON.parse(serialized);
    assert.deepEqual(Object.keys(document).sort(), ["revision", "savedAt", "schemaVersion", "state", "windowPosition"]);
    assert.deepEqual(document.state, { energy: 79.5, hunger: 20.25, happiness: 74.75 });

    const restarted = createPersonalityPersistence({
      userDataPath: harness.userDataPath,
      defaultState: defaults,
      now: () => timestamp,
      logger: { error() {} }
    });
    const restored = await restarted.load();
    assert.equal(restored.status, "loaded");
    assert.deepEqual(restored.state, document.state);
    assert.equal(restored.revision, 1);
  } finally {
    await harness.cleanup();
  }
});

test("saves and restores the manually selected window position across restarts", async () => {
  const harness = await createHarness();
  try {
    await harness.service.load();
    assert.deepEqual(await harness.service.saveWindowPosition({ x: -1920, y: 140 }), {
      status: "saved",
      revision: 1
    });
    assert.deepEqual(harness.service.getSnapshot().windowPosition, { x: -1920, y: 140 });
    assert.equal((await harness.service.save({
      energy: 77,
      hunger: 25,
      happiness: 72
    })).status, "saved");

    const primaryPath = path.join(harness.userDataPath, "personality-state.json");
    const document = JSON.parse(await fs.readFile(primaryPath, "utf8"));
    assert.deepEqual(document.windowPosition, { x: -1920, y: 140 });

    const restarted = createPersonalityPersistence({
      userDataPath: harness.userDataPath,
      defaultState: defaults,
      now: () => timestamp,
      logger: { error() {} }
    });
    const restored = await restarted.load();
    assert.deepEqual(restored.windowPosition, { x: -1920, y: 140 });
    assert.deepEqual(restored.state, { energy: 77, hunger: 25, happiness: 72 });
  } finally {
    await harness.cleanup();
  }
});

test("concurrent need and window-position updates preserve both latest values", async () => {
  const harness = await createHarness();
  try {
    await harness.service.load();
    const results = await Promise.all([
      harness.service.save({ energy: 73, hunger: 31, happiness: 84 }),
      harness.service.saveWindowPosition({ x: 240, y: 180 })
    ]);
    assert.deepEqual(results.map(result => result.status), ["saved", "saved"]);
    const document = JSON.parse(await fs.readFile(
      path.join(harness.userDataPath, "personality-state.json"),
      "utf8"
    ));
    assert.deepEqual(document.state, { energy: 73, hunger: 31, happiness: 84 });
    assert.deepEqual(document.windowPosition, { x: 240, y: 180 });
  } finally {
    await harness.cleanup();
  }
});

test("rejects invalid window positions without changing the current durable snapshot", async () => {
  const harness = await createHarness();
  try {
    await harness.service.load();
    assert.equal((await harness.service.saveWindowPosition({ x: 1.25, y: 2 })).status, "invalid");
    assert.equal((await harness.service.saveWindowPosition({ x: 1, y: 2, extra: true })).status, "invalid");
    await assert.rejects(fs.access(path.join(harness.userDataPath, "personality-state.json")));
  } finally {
    await harness.cleanup();
  }
});

test("rejects invalid snapshots and does not create or alter a save file", async () => {
  const harness = await createHarness();
  try {
    await harness.service.load();
    for (const state of [
      { energy: -1, hunger: 20, happiness: 70 },
      { energy: 101, hunger: 20, happiness: 70 },
      { energy: NaN, hunger: 20, happiness: 70 },
      { energy: 80, hunger: 20 },
      { energy: 80, hunger: 20, happiness: 70, activity: "awake" }
    ]) {
      assert.equal((await harness.service.save(state)).status, "invalid");
    }
    await assert.rejects(fs.access(path.join(harness.userDataPath, "personality-state.json")));
  } finally {
    await harness.cleanup();
  }
});

test("recovers a corrupt primary from the last known-good backup", async () => {
  const harness = await createHarness();
  try {
    await harness.service.load();
    await harness.service.save({ energy: 79, hunger: 20, happiness: 70 });
    await harness.service.save({ energy: 78, hunger: 21, happiness: 71 });

    const primaryPath = path.join(harness.userDataPath, "personality-state.json");
    const backupPath = path.join(harness.userDataPath, "personality-state.backup.json");
    await fs.writeFile(primaryPath, "{ interrupted write", "utf8");

    const restarted = createPersonalityPersistence({
      userDataPath: harness.userDataPath,
      defaultState: defaults,
      now: () => timestamp,
      logger: { error() {} }
    });
    const restored = await restarted.load();
    assert.equal(restored.status, "recovered");
    assert.deepEqual(restored.state, { energy: 79, hunger: 20, happiness: 70 });
    assert.deepEqual(JSON.parse(await fs.readFile(primaryPath, "utf8")).state, restored.state);
    assert.deepEqual(JSON.parse(await fs.readFile(backupPath, "utf8")).state, restored.state);
    const quarantined = (await fs.readdir(harness.userDataPath)).filter(name => name.includes(".corrupt-"));
    assert.equal(quarantined.length, 1);
  } finally {
    await harness.cleanup();
  }
});

test("falls back to defaults while preserving corrupt primary and backup files", async () => {
  const harness = await createHarness();
  try {
    const primaryPath = path.join(harness.userDataPath, "personality-state.json");
    const backupPath = path.join(harness.userDataPath, "personality-state.backup.json");
    await fs.writeFile(primaryPath, "not json", "utf8");
    await fs.writeFile(backupPath, "{ also broken", "utf8");

    const loaded = await harness.service.load();
    assert.equal(loaded.status, "defaults-after-corruption");
    assert.deepEqual(loaded.state, defaults);
    assert.equal(await fs.readFile(primaryPath, "utf8"), "not json");
    assert.equal(await fs.readFile(backupPath, "utf8"), "{ also broken");

    assert.equal((await harness.service.save({ energy: 75, hunger: 30, happiness: 70 })).status, "saved");
    const quarantined = (await fs.readdir(harness.userDataPath)).filter(name => name.includes(".corrupt-"));
    assert.equal(quarantined.length, 1);
    assert.equal(JSON.parse(await fs.readFile(primaryPath, "utf8")).state.energy, 75);
    assert.equal(await fs.readFile(backupPath, "utf8"), "{ also broken");
  } finally {
    await harness.cleanup();
  }
});

test("invalid persisted need values fall back to defaults and remain available for diagnosis", async () => {
  const harness = await createHarness();
  try {
    const primaryPath = path.join(harness.userDataPath, "personality-state.json");
    const invalid = JSON.stringify({
      schemaVersion: 1,
      revision: 8,
      savedAt: timestamp,
      state: { energy: 120, hunger: 20, happiness: 70 }
    });
    await fs.writeFile(primaryPath, invalid, "utf8");
    const loaded = await harness.service.load();
    assert.equal(loaded.status, "defaults-after-corruption");
    assert.deepEqual(loaded.state, defaults);
    assert.equal(await fs.readFile(primaryPath, "utf8"), invalid);
  } finally {
    await harness.cleanup();
  }
});

test("an unknown legacy schema is not guessed or silently migrated", async () => {
  const harness = await createHarness();
  try {
    const primaryPath = path.join(harness.userDataPath, "personality-state.json");
    const legacy = JSON.stringify({
      schemaVersion: 0,
      state: { energy: 50, hunger: 50, happiness: 50 }
    });
    await fs.writeFile(primaryPath, legacy, "utf8");
    const loaded = await harness.service.load();
    assert.equal(loaded.status, "defaults-after-corruption");
    assert.deepEqual(loaded.state, defaults);
    assert.equal(await fs.readFile(primaryPath, "utf8"), legacy);
    assert.equal((await harness.service.save({ energy: 70, hunger: 30, happiness: 80 })).status, "saved");
    const quarantined = (await fs.readdir(harness.userDataPath)).filter(name => name.includes(".corrupt-"));
    assert.equal(quarantined.length, 1);
    assert.equal(await fs.readFile(quarantined[0] ? path.join(harness.userDataPath, quarantined[0]) : primaryPath, "utf8"), legacy);
  } finally {
    await harness.cleanup();
  }
});

test("future primary schemas are preserved and disable writes", async () => {
  const harness = await createHarness();
  try {
    const primaryPath = path.join(harness.userDataPath, "personality-state.json");
    const future = JSON.stringify({
      schemaVersion: 2,
      revision: 99,
      savedAt: timestamp,
      state: { energy: 1, hunger: 2, happiness: 3 },
      futureField: { keep: true }
    });
    await fs.writeFile(primaryPath, future, "utf8");

    const loaded = await harness.service.load();
    assert.equal(loaded.status, "unsupported-version");
    assert.equal(loaded.writable, false);
    assert.equal((await harness.service.save(defaults)).status, "read-only");
    assert.equal(await fs.readFile(primaryPath, "utf8"), future);
  } finally {
    await harness.cleanup();
  }
});

test("a failed primary replacement retains the previous valid primary", async () => {
  const harness = await createHarness();
  try {
    await harness.service.load();
    await harness.service.save({ energy: 79, hunger: 20, happiness: 70 });
    const primaryPath = path.join(harness.userDataPath, "personality-state.json");
    let failPrimaryRename = true;
    const faultFs = {
      mkdir: (...args) => fs.mkdir(...args),
      readFile: (...args) => fs.readFile(...args),
      open: (...args) => fs.open(...args),
      unlink: (...args) => fs.unlink(...args),
      async rename(source, destination) {
        if (destination === primaryPath && failPrimaryRename) {
          failPrimaryRename = false;
          const error = new Error("simulated interrupted replacement");
          error.code = "EIO";
          throw error;
        }
        return fs.rename(source, destination);
      }
    };
    const failing = createPersonalityPersistence({
      userDataPath: harness.userDataPath,
      defaultState: defaults,
      fileSystem: faultFs,
      now: () => timestamp,
      logger: { error() {} }
    });
    assert.equal((await failing.load()).status, "loaded");
    assert.equal((await failing.save({ energy: 10, hunger: 90, happiness: 5 })).status, "failed");
    assert.deepEqual(JSON.parse(await fs.readFile(primaryPath, "utf8")).state, {
      energy: 79, hunger: 20, happiness: 70
    });
  } finally {
    await harness.cleanup();
  }
});

test("successive concurrent updates are serialized and the newest snapshot wins", async () => {
  const harness = await createHarness();
  try {
    await harness.service.load();
    const results = await Promise.all([
      harness.service.save({ energy: 79, hunger: 20, happiness: 70 }),
      harness.service.save({ energy: 78, hunger: 21, happiness: 71 }),
      harness.service.save({ energy: 77, hunger: 22, happiness: 72 })
    ]);
    assert.deepEqual(results.map(result => result.status), ["saved", "saved", "saved"]);
    const document = JSON.parse(await fs.readFile(path.join(harness.userDataPath, "personality-state.json"), "utf8"));
    assert.equal(document.revision, 3);
    assert.deepEqual(document.state, { energy: 77, hunger: 22, happiness: 72 });
  } finally {
    await harness.cleanup();
  }
});

test("a failed write does not poison the queue and a later update succeeds", async () => {
  const harness = await createHarness();
  try {
    const primaryPath = path.join(harness.userDataPath, "personality-state.json");
    let failOnce = true;
    const faultFs = {
      mkdir: (...args) => fs.mkdir(...args),
      readFile: (...args) => fs.readFile(...args),
      open: (...args) => fs.open(...args),
      unlink: (...args) => fs.unlink(...args),
      async rename(source, destination) {
        if (destination === primaryPath && failOnce) {
          failOnce = false;
          const error = new Error("one-time failure");
          error.code = "EIO";
          throw error;
        }
        return fs.rename(source, destination);
      }
    };
    const service = createPersonalityPersistence({
      userDataPath: harness.userDataPath,
      defaultState: defaults,
      fileSystem: faultFs,
      now: () => timestamp,
      logger: { error() {} }
    });
    await service.load();
    assert.equal((await service.save({ energy: 79, hunger: 20, happiness: 70 })).status, "failed");
    assert.equal((await service.save({ energy: 78, hunger: 21, happiness: 71 })).status, "saved");
    assert.deepEqual(JSON.parse(await fs.readFile(primaryPath, "utf8")).state, {
      energy: 78, hunger: 21, happiness: 71
    });
  } finally {
    await harness.cleanup();
  }
});

test("shutdown waits for an accepted write and rejects later saves", async () => {
  const harness = await createHarness();
  try {
    const primaryPath = path.join(harness.userDataPath, "personality-state.json");
    let announceStarted;
    const started = new Promise(resolve => { announceStarted = resolve; });
    let releaseRename;
    const blocked = new Promise(resolve => { releaseRename = resolve; });
    const faultFs = {
      mkdir: (...args) => fs.mkdir(...args),
      readFile: (...args) => fs.readFile(...args),
      open: (...args) => fs.open(...args),
      unlink: (...args) => fs.unlink(...args),
      async rename(source, destination) {
        if (destination === primaryPath) {
          announceStarted();
          await blocked;
        }
        return fs.rename(source, destination);
      }
    };
    const service = createPersonalityPersistence({
      userDataPath: harness.userDataPath,
      defaultState: defaults,
      fileSystem: faultFs,
      now: () => timestamp,
      logger: { error() {} }
    });
    await service.load();
    const savePromise = service.save({ energy: 70, hunger: 30, happiness: 80 });
    await started;
    let shutdownSettled = false;
    const shutdownPromise = service.shutdown().then(value => {
      shutdownSettled = true;
      return value;
    });
    await Promise.resolve();
    assert.equal(shutdownSettled, false);
    assert.equal((await service.save(defaults)).status, "shutting-down");
    releaseRename();
    assert.equal((await savePromise).status, "saved");
    assert.deepEqual(await shutdownPromise, { status: "flushed", revision: 1 });
  } finally {
    await harness.cleanup();
  }
});

test("shutdown retries the latest accepted snapshot once after a failed write", async () => {
  const harness = await createHarness();
  try {
    const primaryPath = path.join(harness.userDataPath, "personality-state.json");
    let failOnce = true;
    const faultFs = {
      mkdir: (...args) => fs.mkdir(...args),
      readFile: (...args) => fs.readFile(...args),
      open: (...args) => fs.open(...args),
      unlink: (...args) => fs.unlink(...args),
      async rename(source, destination) {
        if (destination === primaryPath && failOnce) {
          failOnce = false;
          const error = new Error("transient disk failure");
          error.code = "EIO";
          throw error;
        }
        return fs.rename(source, destination);
      }
    };
    const service = createPersonalityPersistence({
      userDataPath: harness.userDataPath,
      defaultState: defaults,
      fileSystem: faultFs,
      now: () => timestamp,
      logger: { error() {} }
    });
    await service.load();
    assert.equal((await service.save({ energy: 65, hunger: 35, happiness: 90 })).status, "failed");
    assert.deepEqual(await service.shutdown(), { status: "flushed", revision: 1 });
    assert.deepEqual(JSON.parse(await fs.readFile(primaryPath, "utf8")).state, {
      energy: 65, hunger: 35, happiness: 90
    });
  } finally {
    await harness.cleanup();
  }
});

test("persistence contains only the three durable needs, never runtime activity", async () => {
  const harness = await createHarness();
  try {
    await harness.service.load();
    assert.equal((await harness.service.save({
      energy: 80, hunger: 20, happiness: 70, activity: "awake"
    })).status, "invalid");
    assert.equal((await harness.service.save(defaults)).status, "saved");
    const document = JSON.parse(await fs.readFile(path.join(harness.userDataPath, "personality-state.json"), "utf8"));
    assert.deepEqual(Object.keys(document.state).sort(), ["energy", "happiness", "hunger"]);
    assert.equal(Object.hasOwn(document, "activity"), false);
    assert.equal(Object.hasOwn(document, "timer"), false);
  } finally {
    await harness.cleanup();
  }
});
