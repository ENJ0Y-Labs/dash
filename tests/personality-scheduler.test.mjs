import test from "node:test";
import assert from "node:assert/strict";
import { createPersonalityCoordinator } from "../src/scripts/personality/personality-coordinator.mjs";
import { createPersonalityScheduler } from "../src/scripts/personality/personality-scheduler.mjs";
import { EventEmitter } from "node:events";
import { createPowerStatePublisher } from "../electron/power-state-events.cjs";
import { createPowerStateEventHandler } from "../src/scripts/personality/power-state-event-handler.mjs";

function fakeTimers() {
  let nextId = 1;
  const jobs = new Map();
  return {
    jobs,
    schedule(callback, delay) { const id = nextId++; jobs.set(id, { callback, delay }); return id; },
    cancel(id) { jobs.delete(id); },
    tick() { const job = [...jobs.values()][0]; assert.ok(job); job.callback(); }
  };
}

test("starts at most one scheduler and advances using the supplied monotonic clock", () => {
  const timers = fakeTimers();
  const coordinator = createPersonalityCoordinator({ initialTimestamp: 0, initialActivity: "awake" });
  let timestamp = 60_000;
  const scheduler = createPersonalityScheduler({ coordinator, getTimestamp: () => timestamp, schedule: timers.schedule, cancel: timers.cancel });
  assert.equal(scheduler.start(), true);
  assert.equal(scheduler.start(), false);
  assert.equal(timers.jobs.size, 1);
  assert.equal([...timers.jobs.values()][0].delay, 60_000);
  timers.tick();
  assert.equal(coordinator.getState().energy, 79);
  scheduler.destroy();
  coordinator.destroy();
});

test("suspend stops the timer, advances once, and resume rebases without counting suspended time", () => {
  const timers = fakeTimers();
  const coordinator = createPersonalityCoordinator({ initialTimestamp: 0, initialActivity: "awake" });
  let timestamp = 60_000;
  const scheduler = createPersonalityScheduler({ coordinator, getTimestamp: () => timestamp, schedule: timers.schedule, cancel: timers.cancel });
  scheduler.start();
  timers.tick();
  timestamp = 120_000;
  assert.equal(scheduler.suspend(), true);
  assert.equal(scheduler.suspend(), false);
  assert.equal(timers.jobs.size, 0);
  const beforeResume = coordinator.getState();
  timestamp = 10_000_000;
  assert.equal(scheduler.resume(), true);
  assert.equal(scheduler.resume(), false);
  assert.equal(timers.jobs.size, 1);
  assert.deepEqual(coordinator.getState(), beforeResume);
  timestamp = 10_060_000;
  timers.tick();
  assert.equal(coordinator.getState().energy, 77);
  scheduler.destroy();
  coordinator.destroy();
});

test("destroy is idempotent, clears the timer, and prevents restart", () => {
  const timers = fakeTimers();
  const coordinator = createPersonalityCoordinator({ initialTimestamp: 0 });
  const scheduler = createPersonalityScheduler({ coordinator, getTimestamp: () => 1_000, schedule: timers.schedule, cancel: timers.cancel });
  scheduler.start();
  scheduler.destroy();
  scheduler.destroy();
  assert.equal(timers.jobs.size, 0);
  assert.equal(scheduler.start(), false);
  assert.equal(scheduler.resume(), false);
  assert.equal(scheduler.isRunning(), false);
  coordinator.destroy();
});

test("a failed tick stops the scheduler and reports the error without leaking its timer", () => {
  const timers = fakeTimers();
  const errors = [];
  const coordinator = { advanceTo() { throw new Error("tick failed"); }, rebaseTimestamp() {} };
  const scheduler = createPersonalityScheduler({ coordinator, getTimestamp: () => 1_000, schedule: timers.schedule, cancel: timers.cancel, onError: (error) => errors.push(error.message) });
  scheduler.start();
  timers.tick();
  assert.equal(timers.jobs.size, 0);
  assert.equal(scheduler.isRunning(), false);
  assert.deepEqual(errors, ["tick failed"]);
  scheduler.destroy();
});

test("rejects invalid scheduler configuration", () => {
  assert.throws(() => createPersonalityScheduler({}), TypeError);
  assert.throws(() => createPersonalityScheduler({ coordinator: { advanceTo() {}, rebaseTimestamp() {} }, getTimestamp: () => 0, intervalMs: 0 }), RangeError);
});

test("delayed suspend delivery cannot make a resumed renderer count OS suspended time", () => {
  const timers = fakeTimers();
  const powerMonitor = new EventEmitter();
  const pendingRendererNotifications = [];
  let mainMonotonicNs = 0n;
  const powerPublisher = createPowerStatePublisher({
    powerMonitor,
    getWebContents: () => ({ send: (_channel, state) => pendingRendererNotifications.push(state) }),
    monotonicNow: () => mainMonotonicNs
  });
  const coordinator = createPersonalityCoordinator({ initialTimestamp: powerPublisher.getActiveTimestamp(), initialActivity: "awake" });
  const scheduler = createPersonalityScheduler({
    coordinator, getTimestamp: () => powerPublisher.getActiveTimestamp(), schedule: timers.schedule, cancel: timers.cancel
  });
  const deliver = createPowerStateEventHandler(scheduler);

  scheduler.start();
  mainMonotonicNs = 60_000_000_000n;
  timers.tick();
  assert.deepEqual(coordinator.getState(), { energy: 79, hunger: 20.5, happiness: 70 });

  mainMonotonicNs = 90_000_000_000n;
  powerMonitor.emit("suspend");
  assert.deepEqual(pendingRendererNotifications, [{ state: "suspend", sequence: 1 }]);
  mainMonotonicNs = 7_290_000_000_000n;
  powerMonitor.emit("resume");
  assert.deepEqual(pendingRendererNotifications, [
    { state: "suspend", sequence: 1 }, { state: "resume", sequence: 2 }
  ]);

  // The resume rebase is authoritative before the renderer handles either
  // queued notification. Unverified time since the previous renderer tick is
  // discarded rather than risking sleep being counted.
  timers.tick();
  assert.deepEqual(coordinator.getState(), { energy: 79, hunger: 20.5, happiness: 70 });
  for (const notification of pendingRendererNotifications) deliver(notification);
  assert.equal(scheduler.isRunning(), true);
  assert.equal(scheduler.isSuspended(), false);

  mainMonotonicNs = 7_350_000_000_000n;
  timers.tick();
  assert.deepEqual(coordinator.getState(), { energy: 78, hunger: 21, happiness: 70 });

  scheduler.destroy();
  coordinator.destroy();
  powerPublisher.destroy();
});

test("missed main-process suspend callback excludes two hours from personality calculations and recovers", () => {
  const timers = fakeTimers();
  const powerMonitor = new EventEmitter();
  const pendingRendererNotifications = [];
  let mainMonotonicNs = 0n;
  const powerPublisher = createPowerStatePublisher({
    powerMonitor,
    getWebContents: () => ({ send: (_channel, event) => pendingRendererNotifications.push(event) }),
    monotonicNow: () => mainMonotonicNs
  });
  const coordinator = createPersonalityCoordinator({
    initialTimestamp: powerPublisher.getActiveTimestamp(),
    initialActivity: "awake"
  });
  const scheduler = createPersonalityScheduler({
    coordinator,
    getTimestamp: () => powerPublisher.getActiveTimestamp(),
    schedule: timers.schedule,
    cancel: timers.cancel
  });
  const deliver = createPowerStateEventHandler(scheduler);

  scheduler.start();
  mainMonotonicNs = 60_000_000_000n;
  timers.tick();
  assert.deepEqual(coordinator.getState(), { energy: 79, hunger: 20.5, happiness: 70 });

  // Simulate Windows sleeping for two hours without the main process handling
  // the suspend event. Only resume is delivered to the main process.
  mainMonotonicNs += 7_200_000_000_000n;
  powerMonitor.emit("resume");

  // The renderer ticks before it receives the queued resume notification.
  // The authoritative main-process timestamp is already safely rebased.
  timers.tick();
  assert.deepEqual(coordinator.getState(), { energy: 79, hunger: 20.5, happiness: 70 });
  assert.equal(pendingRendererNotifications.length, 1);
  assert.deepEqual(pendingRendererNotifications[0], { state: "resume", sequence: 1 });
  deliver(pendingRendererNotifications.shift());
  assert.equal(scheduler.isRunning(), true);

  mainMonotonicNs += 60_000_000_000n;
  timers.tick();
  assert.deepEqual(coordinator.getState(), { energy: 78, hunger: 21, happiness: 70 });

  // Verify another complete suspend/resume cycle after recovery.
  powerMonitor.emit("suspend");
  const beforeSecondSleep = coordinator.getState();
  mainMonotonicNs += 7_200_000_000_000n;
  powerMonitor.emit("resume");
  timers.tick();
  assert.deepEqual(coordinator.getState(), beforeSecondSleep);
  for (const notification of pendingRendererNotifications.splice(0)) deliver(notification);

  mainMonotonicNs += 60_000_000_000n;
  timers.tick();
  assert.deepEqual(coordinator.getState(), { energy: 77, hunger: 21.5, happiness: 70 });

  scheduler.destroy();
  coordinator.destroy();
  powerPublisher.destroy();
});

test("duplicate and out-of-order renderer notifications remain idempotent", () => {
  const timers = fakeTimers();
  const coordinator = createPersonalityCoordinator({ initialTimestamp: 0, initialActivity: "awake" });
  let timestamp = 60_000;
  const scheduler = createPersonalityScheduler({ coordinator, getTimestamp: () => timestamp, schedule: timers.schedule, cancel: timers.cancel });
  scheduler.start();
  assert.equal(scheduler.resume(), false);
  assert.equal(scheduler.suspend(), true);
  assert.equal(scheduler.suspend(), false);
  assert.equal(scheduler.resume(), true);
  assert.equal(scheduler.resume(), false);
  assert.equal(scheduler.suspend(), true);
  assert.equal(scheduler.resume(), true);
  timestamp = 120_000;
  timers.tick();
  assert.deepEqual(coordinator.getState(), { energy: 78, hunger: 21, happiness: 70 });
  scheduler.destroy();
  coordinator.destroy();
});


test("resume retries one transient timestamp failure and resumes normal personality calculations", () => {
  const timers = fakeTimers();
  const powerMonitor = new EventEmitter();
  let timestamp = 0;
  let failFirstResumeTimestamp = false;
  let resumeTimestampAttempts = 0;
  const errors = [];
  const coordinator = createPersonalityCoordinator({ initialTimestamp: 0, initialActivity: "awake" });
  const scheduler = createPersonalityScheduler({
    coordinator,
    getTimestamp: () => {
      if (failFirstResumeTimestamp) {
        resumeTimestampAttempts += 1;
        if (resumeTimestampAttempts === 1) throw new Error("transient timestamp failure");
      }
      return timestamp;
    },
    schedule: timers.schedule,
    cancel: timers.cancel,
    onError: (error) => errors.push(error.message)
  });
  const deliver = createPowerStateEventHandler(scheduler);

  scheduler.start();
  timestamp = 60_000;
  timers.tick();
  assert.deepEqual(coordinator.getState(), { energy: 79, hunger: 20.5, happiness: 70 });

  assert.equal(deliver({ state: "suspend", sequence: 1 }), true);
  const beforeResume = coordinator.getState();
  assert.equal(timers.jobs.size, 0);

  // Simulate the uncertain two-hour interval. The first resume timestamp
  // request fails, and the bounded retry succeeds without advancing state.
  timestamp = 7_260_000;
  failFirstResumeTimestamp = true;
  assert.equal(deliver({ state: "resume", sequence: 2 }), true);
  assert.equal(resumeTimestampAttempts, 2);
  assert.deepEqual(coordinator.getState(), beforeResume);
  assert.equal(scheduler.isSuspended(), false);
  assert.equal(scheduler.isRunning(), true);
  assert.equal(timers.jobs.size, 1);
  assert.deepEqual(errors, []);

  // The consumed notification cannot resume the scheduler a second time.
  assert.equal(deliver({ state: "resume", sequence: 2 }), false);
  assert.equal(resumeTimestampAttempts, 2);

  timestamp += 60_000;
  timers.tick();
  assert.deepEqual(coordinator.getState(), { energy: 78, hunger: 21, happiness: 70 });

  scheduler.destroy();
  coordinator.destroy();
});

test("resume remains safely suspended and reports the final error after two timestamp failures", () => {
  const timers = fakeTimers();
  let failTimestamp = false;
  let timestampAttempts = 0;
  const errors = [];
  const coordinator = createPersonalityCoordinator({ initialTimestamp: 0 });
  const scheduler = createPersonalityScheduler({
    coordinator,
    getTimestamp: () => {
      if (failTimestamp) {
        timestampAttempts += 1;
        throw new Error(`timestamp failure ${timestampAttempts}`);
      }
      return 0;
    },
    schedule: timers.schedule,
    cancel: timers.cancel,
    onError: (error) => errors.push(error.message)
  });

  scheduler.start();
  assert.equal(scheduler.suspend(), true);
  failTimestamp = true;
  assert.equal(scheduler.resume(), false);

  assert.equal(timestampAttempts, 2);
  assert.equal(scheduler.isSuspended(), true);
  assert.equal(scheduler.isRunning(), false);
  assert.equal(timers.jobs.size, 0);
  assert.deepEqual(errors, ["timestamp failure 2"]);

  scheduler.destroy();
  coordinator.destroy();
});
