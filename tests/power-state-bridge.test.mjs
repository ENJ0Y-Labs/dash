import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { createPowerStatePublisher } from "../electron/power-state-events.cjs";

test("publishes only suspend and resume from the main-process power monitor", () => {
  const powerMonitor = new EventEmitter();
  const sent = [];
  const contents = { send: (...args) => sent.push(args), isDestroyed: () => false };
  const publisher = createPowerStatePublisher({ powerMonitor, getWebContents: () => contents });
  powerMonitor.emit("suspend");
  powerMonitor.emit("resume");
  assert.deepEqual(sent, [["dash:power-state", "suspend"], ["dash:power-state", "resume"]]);
  publisher.destroy();
  assert.equal(powerMonitor.listenerCount("suspend"), 0);
  assert.equal(powerMonitor.listenerCount("resume"), 0);
});

test("ignores notifications when the renderer is unavailable or destroyed", () => {
  const powerMonitor = new EventEmitter();
  let current = null;
  const publisher = createPowerStatePublisher({ powerMonitor, getWebContents: () => current });
  powerMonitor.emit("suspend");
  current = { send() { throw new Error("must not send"); }, isDestroyed: () => true };
  powerMonitor.emit("resume");
  publisher.destroy();
});

test("publisher cleanup is idempotent", () => {
  const powerMonitor = new EventEmitter();
  const publisher = createPowerStatePublisher({ powerMonitor, getWebContents: () => null });
  publisher.destroy();
  publisher.destroy();
  assert.equal(powerMonitor.listenerCount("suspend"), 0);
  assert.equal(powerMonitor.listenerCount("resume"), 0);
});

test("rejects invalid publisher dependencies", () => {
  assert.throws(() => createPowerStatePublisher({ powerMonitor: {}, getWebContents: () => null }), TypeError);
  assert.throws(() => createPowerStatePublisher({ powerMonitor: new EventEmitter() }), TypeError);
});

test("preload exposes a filtered, removable power-state subscription only", () => {
  const source = readFileSync(new URL("../electron/preload.js", import.meta.url), "utf8");
  const exposed = {};
  const listeners = new Map();
  const ipcRenderer = {
    on(channel, listener) {
      if (!listeners.has(channel)) listeners.set(channel, new Set());
      listeners.get(channel).add(listener);
    },
    removeListener(channel, listener) { listeners.get(channel)?.delete(listener); },
    send() {}
  };
  runInNewContext(source, {
    require(name) {
      assert.equal(name, "electron");
      return { contextBridge: { exposeInMainWorld(name, api) { exposed[name] = api; } }, ipcRenderer };
    },
    process: { argv: [] }
  });
  assert.equal(typeof exposed.dash.onPowerStateChanged, "function");
  assert.equal(Object.hasOwn(exposed.dash, "ipcRenderer"), false);
  const received = [];
  const unsubscribe = exposed.dash.onPowerStateChanged((state) => received.push(state));
  const listener = [...listeners.get("dash:power-state")][0];
  for (const state of ["suspend", "resume", "arbitrary", null, {}, 1]) listener({}, state);
  assert.deepEqual(received, ["suspend", "resume"]);
  unsubscribe();
  assert.equal(listeners.get("dash:power-state").size, 0);
});
