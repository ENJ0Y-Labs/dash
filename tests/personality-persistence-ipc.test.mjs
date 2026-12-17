import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  LOAD_CHANNEL,
  SAVE_CHANNEL,
  createPersonalityPersistenceIpcHandlers,
  registerPersonalityPersistenceIpc
} = require("../electron/personality-persistence-ipc.cjs");
const { isTrustedDashSender } = require("../electron/window-dragging.cjs");

const state = Object.freeze({ energy: 79.5, hunger: 20.25, happiness: 74.75 });

function trustedContext() {
  const mainFrame = { url: "app://dash/index.html" };
  const webContents = { mainFrame };
  const mainWindow = { webContents, isDestroyed: () => false };
  return {
    mainWindow,
    event: { sender: webContents, senderFrame: mainFrame }
  };
}

function createHandlerHarness() {
  const context = trustedContext();
  const saves = [];
  const persistence = {
    getSnapshot: () => ({ state, writable: true, status: "loaded", revision: 4 }),
    save: async (snapshot) => {
      saves.push(snapshot);
      return { status: "saved", revision: 5 };
    }
  };
  const handlers = createPersonalityPersistenceIpcHandlers({
    persistence,
    getMainWindow: () => context.mainWindow,
    isTrustedSender: isTrustedDashSender
  });
  return { ...context, handlers, saves };
}

test("trusted top-level renderer can load only a state snapshot and write capability", async () => {
  const harness = createHandlerHarness();
  const result = await harness.handlers.load(harness.event);
  assert.deepEqual(result, {
    state: { energy: 79.5, hunger: 20.25, happiness: 74.75 },
    writable: true
  });
  assert.equal(Object.hasOwn(result, "path"), false);
  assert.equal(Object.hasOwn(result, "fileSystem"), false);
});

test("load rejects untrusted, subframe, destroyed-window and extra-argument requests", async () => {
  const harness = createHandlerHarness();
  assert.equal(await harness.handlers.load({ sender: {}, senderFrame: harness.event.senderFrame }), null);
  assert.equal(await harness.handlers.load({
    sender: harness.event.sender,
    senderFrame: { url: "app://dash/index.html" }
  }), null);
  assert.equal(await harness.handlers.load(harness.event, "unexpected"), null);
  assert.equal(await harness.handlers.load(harness.event, { path: "C:\\secret" }), null);
  harness.mainWindow.isDestroyed = () => true;
  assert.equal(await harness.handlers.load(harness.event), null);
});

test("save forwards one snapshot only from the trusted top-level renderer", async () => {
  const harness = createHandlerHarness();
  const result = await harness.handlers.save(harness.event, state);
  assert.deepEqual(result, { status: "saved", revision: 5 });
  assert.deepEqual(harness.saves, [state]);
  assert.deepEqual(await harness.handlers.save(harness.event, state, "extra"), { status: "rejected" });
  assert.deepEqual(await harness.handlers.save({ sender: {}, senderFrame: harness.event.senderFrame }, state), { status: "rejected" });
  assert.equal(harness.saves.length, 1);
});

test("registration exposes only the two fixed persistence channels and cleans them up", () => {
  const harness = createHandlerHarness();
  const registered = new Map();
  const removed = [];
  const ipcMain = {
    handle(channel, callback) { registered.set(channel, callback); },
    removeHandler(channel) { removed.push(channel); registered.delete(channel); }
  };
  const cleanup = registerPersonalityPersistenceIpc({
    ipcMain,
    persistence: {
      getSnapshot: () => ({ state, writable: true }),
      save: async () => ({ status: "saved" })
    },
    getMainWindow: () => harness.mainWindow,
    isTrustedSender: isTrustedDashSender
  });
  assert.deepEqual([...registered.keys()].sort(), [LOAD_CHANNEL, SAVE_CHANNEL].sort());
  cleanup();
  assert.deepEqual(removed.sort(), [LOAD_CHANNEL, SAVE_CHANNEL].sort());
  assert.equal(registered.size, 0);
});

test("preload exposes validated load and save methods without exposing IPC or filesystem APIs", async () => {
  const source = readFileSync(new URL("../electron/preload.js", import.meta.url), "utf8");
  const exposed = {};
  const calls = [];
  const ipcRenderer = {
    invoke: async (channel, ...args) => {
      calls.push([channel, ...args]);
      if (channel === LOAD_CHANNEL) return { state, writable: true };
      if (channel === SAVE_CHANNEL) return { status: "saved", revision: 5 };
      throw new Error("unexpected channel");
    },
    on() {},
    removeListener() {},
    send() {},
    sendSync: () => 123
  };
  runInNewContext(source, {
    require(name) {
      assert.equal(name, "electron");
      return { contextBridge: { exposeInMainWorld(name, api) { exposed[name] = api; } }, ipcRenderer };
    },
    process: { argv: [] },
    URL,
    Object,
    Promise
  });

  const loaded = await exposed.dash.loadPersonalityState();
  assert.deepEqual(JSON.parse(JSON.stringify(loaded)), {
    state: { energy: 79.5, hunger: 20.25, happiness: 74.75 },
    writable: true
  });
  assert.deepEqual(await exposed.dash.savePersonalityState(state), { status: "saved", revision: 5 });
  assert.deepEqual(JSON.parse(JSON.stringify(await exposed.dash.savePersonalityState({ ...state, activity: "awake" }))), { status: "invalid" });
  assert.deepEqual(calls.map(call => call[0]), [LOAD_CHANNEL, SAVE_CHANNEL]);
  assert.equal(Object.hasOwn(exposed.dash, "ipcRenderer"), false);
  assert.equal(Object.hasOwn(exposed.dash, "readFile"), false);
  assert.equal(Object.hasOwn(exposed.dash, "writeFile"), false);
});

test("preload rejects malformed load results and converts IPC failures into safe fallbacks", async () => {
  const source = readFileSync(new URL("../electron/preload.js", import.meta.url), "utf8");
  for (const response of [
    null,
    { state: { energy: 80, hunger: 20 }, writable: true },
    { state: { energy: 80, hunger: 20, happiness: 70 }, writable: "yes" },
    { state: { energy: 101, hunger: 20, happiness: 70 }, writable: true },
    { state: { energy: 80, hunger: 20, happiness: 70, activity: "awake" }, writable: true }
  ]) {
    const exposed = {};
    const ipcRenderer = { invoke: async () => response, on() {}, removeListener() {}, send() {}, sendSync: () => 1 };
    runInNewContext(source, {
      require: () => ({ contextBridge: { exposeInMainWorld(name, api) { exposed[name] = api; } }, ipcRenderer }),
      process: { argv: [] },
      URL,
      Object,
      Promise
    });
    assert.equal(await exposed.dash.loadPersonalityState(), null);
  }

  const exposed = {};
  const ipcRenderer = { invoke: async () => { throw new Error("IPC unavailable"); }, on() {}, removeListener() {}, send() {}, sendSync: () => 1 };
  runInNewContext(source, {
    require: () => ({ contextBridge: { exposeInMainWorld(name, api) { exposed[name] = api; } }, ipcRenderer }),
    process: { argv: [] },
    URL,
    Object,
    Promise
  });
  assert.equal(await exposed.dash.loadPersonalityState(), null);
  assert.deepEqual(JSON.parse(JSON.stringify(await exposed.dash.savePersonalityState(state))), { status: "unavailable" });
});
