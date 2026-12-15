import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { createActiveTimestampRequestHandler, createPowerStatePublisher } from "../electron/power-state-events.cjs";
import { createPowerStateEventHandler } from "../src/scripts/personality/power-state-event-handler.mjs";

test("main-process active clock accumulates awake time and freezes during OS suspension", () => {
  const powerMonitor = new EventEmitter();
  const sent = [];
  const contents = { send: (...args) => sent.push(args), isDestroyed: () => false };
  let nowNs = 0n;
  const publisher = createPowerStatePublisher({ powerMonitor, getWebContents: () => contents, monotonicNow: () => nowNs });
  nowNs = 5_000_000_000n;
  assert.equal(publisher.getActiveTimestamp(), 5_000);
  nowNs = 8_000_000_000n;
  assert.equal(publisher.getActiveTimestamp(), 8_000);
  powerMonitor.emit("suspend");
  assert.equal(publisher.getActiveTimestamp(), 8_000);
  nowNs = 7_208_000_000_000n;
  assert.equal(publisher.getActiveTimestamp(), 8_000);
  powerMonitor.emit("resume");
  assert.equal(publisher.getActiveTimestamp(), 8_000);
  nowNs += 2_500_000_000n;
  assert.equal(publisher.getActiveTimestamp(), 10_500);
  assert.deepEqual(sent, [
    ["dash:power-state", { state: "suspend", sequence: 1 }],
    ["dash:power-state", { state: "resume", sequence: 2 }]
  ]);
  publisher.destroy();
  assert.equal(powerMonitor.listenerCount("suspend"), 0);
  assert.equal(powerMonitor.listenerCount("resume"), 0);
});

test("unexpected and duplicate resume notifications preserve a monotonic active clock", () => {
  const powerMonitor = new EventEmitter();
  const sent = [];
  let nowNs = 0n;
  const publisher = createPowerStatePublisher({ powerMonitor, getWebContents: () => ({ send: (...args) => sent.push(args) }), monotonicNow: () => nowNs });
  powerMonitor.emit("resume");
  nowNs = 2_000_000_000n;
  powerMonitor.emit("suspend"); // stale suspend callback is ignored after unexpected resume
  nowNs = 100_000_000_000n;
  powerMonitor.emit("resume");
  powerMonitor.emit("resume");
  nowNs = 103_000_000_000n;
  assert.equal(publisher.getActiveTimestamp(), 3_000);
  assert.deepEqual(sent, [
    ["dash:power-state", { state: "resume", sequence: 1 }],
    ["dash:power-state", { state: "resume", sequence: 2 }],
    ["dash:power-state", { state: "resume", sequence: 3 }]
  ]);
  publisher.destroy();
});

test("missed suspend callback discards uncertain time and preserves the last verified timestamp", () => {
  const powerMonitor = new EventEmitter();
  let nowNs = 0n;
  const publisher = createPowerStatePublisher({ powerMonitor, getWebContents: () => null, monotonicNow: () => nowNs });

  nowNs = 60_000_000_000n;
  assert.equal(publisher.getActiveTimestamp(), 60_000);

  // Two hours elapse, but the main process never receives the suspend event.
  nowNs += 7_200_000_000_000n;
  powerMonitor.emit("resume");
  assert.equal(publisher.getActiveTimestamp(), 60_000);

  // Awake accounting resumes from the new baseline.
  nowNs += 60_000_000_000n;
  assert.equal(publisher.getActiveTimestamp(), 120_000);

  // A subsequent complete sleep cycle still freezes and resumes correctly.
  powerMonitor.emit("suspend");
  nowNs += 7_200_000_000_000n;
  powerMonitor.emit("resume");
  assert.equal(publisher.getActiveTimestamp(), 120_000);
  nowNs += 60_000_000_000n;
  assert.equal(publisher.getActiveTimestamp(), 180_000);
  publisher.destroy();
});

test("delayed main-process suspend callback after resume cannot add sleep time", () => {
  const powerMonitor = new EventEmitter();
  let nowNs = 0n;
  const publisher = createPowerStatePublisher({ powerMonitor, getWebContents: () => null, monotonicNow: () => nowNs });
  nowNs = 60_000_000_000n;
  assert.equal(publisher.getActiveTimestamp(), 60_000);

  // The main process observes resume first. A delayed suspend callback from
  // the same OS cycle then arrives and must not freeze or inflate the clock.
  nowNs += 7_200_000_000_000n;
  powerMonitor.emit("resume");
  powerMonitor.emit("suspend");
  assert.equal(publisher.getActiveTimestamp(), 60_000);
  nowNs += 60_000_000_000n;
  assert.equal(publisher.getActiveTimestamp(), 120_000);
  publisher.destroy();
});

test("late suspend callback processed before its matching resume is discarded on resume", () => {
  const powerMonitor = new EventEmitter();
  let nowNs = 0n;
  const publisher = createPowerStatePublisher({ powerMonitor, getWebContents: () => null, monotonicNow: () => nowNs });
  nowNs = 60_000_000_000n;
  assert.equal(publisher.getActiveTimestamp(), 60_000);

  // The OS has already resumed when the main event loop finally processes
  // the queued suspend callback. Its clock sample therefore spans the sleep.
  nowNs += 7_200_000_000_000n;
  powerMonitor.emit("suspend");
  powerMonitor.emit("resume");
  assert.equal(publisher.getActiveTimestamp(), 60_000);

  nowNs += 60_000_000_000n;
  assert.equal(publisher.getActiveTimestamp(), 120_000);
  publisher.destroy();
});

test("clock failures during suspend and resume do not mutate accumulated time and can recover", () => {
  const powerMonitor = new EventEmitter();
  let nowNs = 0n;
  let fail = false;
  const publisher = createPowerStatePublisher({
    powerMonitor,
    getWebContents: () => null,
    monotonicNow: () => {
      if (fail) throw new Error("clock unavailable");
      return nowNs;
    }
  });

  nowNs = 1_000_000_000n;
  assert.equal(publisher.getActiveTimestamp(), 1_000);
  fail = true;
  assert.doesNotThrow(() => powerMonitor.emit("suspend"));
  fail = false;
  nowNs = 2_000_000_000n;
  powerMonitor.emit("resume");
  assert.equal(publisher.getActiveTimestamp(), 1_000);

  nowNs += 1_000_000_000n;
  assert.equal(publisher.getActiveTimestamp(), 2_000);
  powerMonitor.emit("suspend"); // stale suspend after resume is ignored
  powerMonitor.emit("suspend"); // next suspend enters the suspended state
  fail = true;
  assert.doesNotThrow(() => powerMonitor.emit("resume"));
  fail = false;
  nowNs = 7_202_000_000_000n;
  powerMonitor.emit("resume");
  assert.equal(publisher.getActiveTimestamp(), 2_000);
  nowNs += 1_000_000_000n;
  assert.equal(publisher.getActiveTimestamp(), 3_000);
  publisher.destroy();
});

test("ignores notifications when the renderer is unavailable or destroyed", () => {
  const powerMonitor = new EventEmitter();
  let current = null;
  let nowNs = 0n;
  const publisher = createPowerStatePublisher({ powerMonitor, getWebContents: () => current, monotonicNow: () => nowNs });
  nowNs = 1_000_000_000n;
  assert.equal(publisher.getActiveTimestamp(), 1_000);
  powerMonitor.emit("suspend");
  current = { send() { throw new Error("must not send"); }, isDestroyed: () => true };
  nowNs = 9_000_000_000n;
  powerMonitor.emit("resume");
  assert.equal(publisher.getActiveTimestamp(), 1_000);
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

test("rejects invalid publisher dependencies and monotonic clock values", () => {
  assert.throws(() => createPowerStatePublisher({ powerMonitor: {}, getWebContents: () => null }), TypeError);
  assert.throws(() => createPowerStatePublisher({ powerMonitor: new EventEmitter() }), TypeError);
  assert.throws(() => createPowerStatePublisher({ powerMonitor: new EventEmitter(), getWebContents: () => null, monotonicNow: () => 0 }), TypeError);
});

test("active timestamp IPC accepts only the trusted sender and an empty payload", () => {
  let trusted = true;
  const handler = createActiveTimestampRequestHandler({ getTimestamp: () => 123.5, isTrustedSender: () => trusted });
  const event = {};
  handler(event);
  assert.equal(event.returnValue, 123.5);
  handler(event, "unexpected");
  assert.equal(event.returnValue, null);
  trusted = false;
  handler(event);
  assert.equal(event.returnValue, null);
});

test("active timestamp IPC rejects invalid timestamp results and validator failures", () => {
  let value = NaN;
  const handler = createActiveTimestampRequestHandler({ getTimestamp: () => value, isTrustedSender: () => true });
  const event = {};
  handler(event);
  assert.equal(event.returnValue, null);
  value = -1;
  handler(event);
  assert.equal(event.returnValue, null);
  const throwing = createActiveTimestampRequestHandler({ getTimestamp: () => { throw new Error("clock unavailable"); }, isTrustedSender: () => true });
  throwing(event);
  assert.equal(event.returnValue, null);
});

test("preload exposes a filtered removable power subscription and scoped active timestamp getter", () => {
  const source = readFileSync(new URL("../electron/preload.js", import.meta.url), "utf8");
  const exposed = {};
  const listeners = new Map();
  const ipcRenderer = {
    on(channel, listener) {
      if (!listeners.has(channel)) listeners.set(channel, new Set());
      listeners.get(channel).add(listener);
    },
    removeListener(channel, listener) { listeners.get(channel)?.delete(listener); },
    send() {},
    sendSync(channel, ...args) {
      assert.equal(channel, "dash:get-active-timestamp");
      assert.deepEqual(args, []);
      return 456.75;
    }
  };
  runInNewContext(source, {
    require(name) {
      assert.equal(name, "electron");
      return { contextBridge: { exposeInMainWorld(name, api) { exposed[name] = api; } }, ipcRenderer };
    },
    process: { argv: [] }
  });
  assert.equal(typeof exposed.dash.onPowerStateChanged, "function");
  assert.equal(typeof exposed.dash.getActiveTimestamp, "function");
  assert.equal(exposed.dash.getActiveTimestamp(), 456.75);
  assert.equal(Object.hasOwn(exposed.dash, "ipcRenderer"), false);
  const received = [];
  const unsubscribe = exposed.dash.onPowerStateChanged((event) => received.push(event));
  const listener = [...listeners.get("dash:power-state")][0];
  for (const event of [
    { state: "suspend", sequence: 1 }, { state: "resume", sequence: 2 },
    { state: "invalid", sequence: 3 }, { state: "suspend", sequence: 0 },
    { state: "suspend", sequence: 4, extra: true }, "suspend", null
  ]) listener({}, event);
  assert.deepEqual(received, [{ state: "suspend", sequence: 1 }, { state: "resume", sequence: 2 }]);
  unsubscribe();
  assert.equal(listeners.get("dash:power-state").size, 0);
});

test("power event handler ignores duplicate, malformed, and out-of-order notifications", () => {
  const calls = [];
  const scheduler = { suspend: () => calls.push("suspend"), resume: () => calls.push("resume") };
  const handle = createPowerStateEventHandler(scheduler);
  assert.equal(handle({ state: "resume", sequence: 2 }), true);
  assert.equal(handle({ state: "suspend", sequence: 1 }), false);
  assert.equal(handle({ state: "resume", sequence: 2 }), false);
  assert.equal(handle({ state: "invalid", sequence: 3 }), false);
  assert.equal(handle({ state: "suspend", sequence: 3, extra: true }), false);
  assert.equal(handle({ state: "suspend", sequence: 3 }), true);
  assert.equal(handle({ state: "resume", sequence: 4 }), true);
  assert.deepEqual(calls, ["resume", "suspend", "resume"]);
});

test("valid synchronous timestamp reply is assigned once without an initial null write", () => {
  let assigned = false;
  let storedValue = null;
  const event = {};
  Object.defineProperty(event, "returnValue", {
    get: () => storedValue,
    set(value) {
      if (!assigned) {
        assigned = true;
        storedValue = value;
      }
    }
  });
  const handler = createActiveTimestampRequestHandler({
    getTimestamp: () => 42.25,
    isTrustedSender: () => true
  });
  handler(event);
  assert.equal(assigned, true);
  assert.equal(storedValue, 42.25);
});
