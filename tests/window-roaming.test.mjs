import test from "node:test";
import assert from "node:assert/strict";
import {
  createWindowRoamingController,
  DEFAULT_ROAMING_CONFIG
} from "../electron/window-roaming.cjs";

class FakeScheduler {
  constructor() {
    this.time = 0;
    this.nextId = 1;
    this.jobs = new Map();
  }
  now = () => this.time;
  setTimeout = (callback, delay) => {
    const id = this.nextId++;
    this.jobs.set(id, { callback, dueAt: this.time + delay });
    return id;
  };
  clearTimeout = (id) => this.jobs.delete(id);
  advance(milliseconds) {
    const target = this.time + milliseconds;
    let guard = 0;
    while (guard++ < 10000) {
      const next = [...this.jobs.entries()]
        .filter(([, job]) => job.dueAt <= target)
        .sort((a, b) => a[1].dueAt - b[1].dueAt)[0];
      if (!next) break;
      const [id, job] = next;
      this.jobs.delete(id);
      this.time = job.dueAt;
      job.callback();
    }
    assert.ok(guard < 10000, "scheduler did not settle");
    this.time = target;
  }
  get activeCount() { return this.jobs.size; }
}

function createHarness(config = DEFAULT_ROAMING_CONFIG) {
  const scheduler = new FakeScheduler();
  const area = { x: 100, y: 50, width: 800, height: 600 };
  let bounds = { x: 400, y: 200, width: 240, height: 260 };
  const positions = [];
  const visibility = [];
  const controller = createWindowRoamingController({
    getWindowBounds: () => ({ ...bounds }),
    getPrimaryDisplayWorkArea: () => ({ ...area }),
    setWindowPosition: (x, y) => {
      bounds = { ...bounds, x, y };
      positions.push({ x, y, at: scheduler.time });
    },
    onVisibilityChange: (hidden) => visibility.push(hidden),
    now: scheduler.now,
    scheduler,
    width: 240,
    height: 260,
    config
  });
  return {
    controller, scheduler, positions, visibility, area,
    get bounds() { return { ...bounds }; },
    set bounds(value) { bounds = { ...value }; }
  };
}

test("roaming starts at the left or right side according to a validated direction", () => {
  const right = createHarness();
  assert.equal(right.controller.start(1), true);
  assert.deepEqual(right.bounds, { x: 400, y: 200, width: 240, height: 260 });
  right.controller.stop();

  const left = createHarness();
  assert.equal(left.controller.start(-1), true);
  assert.deepEqual(left.bounds, { x: 400, y: 200, width: 240, height: 260 });
  left.controller.destroy();
});

test("starting roaming preserves the current native position and clamps only the vertical coordinate", () => {
  const harness = createHarness();
  harness.bounds = { ...harness.bounds, x: 515, y: 9999 };
  harness.controller.start(1);
  assert.equal(harness.bounds.x, 515);
  assert.equal(harness.bounds.y, harness.area.y + harness.area.height - harness.bounds.height);
  harness.controller.destroy();
});

test("movement uses elapsed time and approximately the configured pixels per second", () => {
  const harness = createHarness();
  harness.controller.start(1);
  harness.scheduler.advance(500);
  assert.ok(harness.bounds.x >= 435 && harness.bounds.x <= 445);
  assert.equal(harness.bounds.y, 200);
  harness.controller.destroy();
});

test("the entire window crosses the right edge before wrapping beyond the left edge", () => {
  const harness = createHarness();
  harness.bounds = { ...harness.bounds, x: 660 };
  harness.controller.start(1);
  harness.scheduler.advance(3100);
  assert.equal(harness.controller.getState().hidden, true);
  assert.equal(harness.bounds.x, harness.area.x - harness.bounds.width);
  assert.equal(harness.bounds.x + harness.bounds.width, harness.area.x);
  assert.deepEqual(harness.visibility, [true]);
  harness.controller.destroy();
});

test("the entire window crosses the left edge before wrapping beyond the right edge", () => {
  const harness = createHarness();
  harness.bounds = { ...harness.bounds, x: 100 };
  harness.controller.start(-1);
  harness.scheduler.advance(3100);
  assert.equal(harness.controller.getState().hidden, true);
  assert.equal(harness.bounds.x, harness.area.x + harness.area.width);
  assert.equal(harness.bounds.x, 900);
  assert.deepEqual(harness.visibility, [true]);
  harness.controller.destroy();
});

test("hidden state suspends movement updates and re-enters after its bounded delay", () => {
  const harness = createHarness();
  harness.bounds = { ...harness.bounds, x: 660 };
  harness.controller.start(1);
  harness.scheduler.advance(3100);
  const positionCount = harness.positions.length;
  assert.equal(harness.scheduler.activeCount, 1);
  harness.scheduler.advance(500);
  assert.equal(harness.positions.length, positionCount);
  assert.equal(harness.controller.getState().hidden, true);
  harness.scheduler.advance(550);
  assert.equal(harness.controller.getState().hidden, false);
  assert.deepEqual(harness.visibility, [true, false]);
  assert.equal(harness.scheduler.activeCount, 1);
  harness.controller.destroy();
});

test("hover and drag pauses remain independent until both are released", () => {
  const harness = createHarness();
  harness.controller.start(1);
  harness.controller.pause("hover");
  harness.controller.pause("drag");
  harness.controller.resume("hover");
  assert.equal(harness.controller.getState().paused, true);
  assert.equal(harness.scheduler.activeCount, 0);
  harness.controller.resume("drag");
  assert.equal(harness.controller.getState().paused, false);
  assert.equal(harness.scheduler.activeCount, 1);
  harness.controller.destroy();
});

test("overlapping animation and drag pauses require both reasons to resume", () => {
  const harness = createHarness();
  harness.controller.start(1);
  assert.equal(harness.controller.pause("drag"), true);
  assert.equal(harness.controller.pause("animation"), true);
  assert.equal(harness.controller.resume("drag"), true);
  assert.equal(harness.controller.getState().paused, true);
  assert.equal(harness.scheduler.activeCount, 0);
  assert.equal(harness.controller.resume("animation"), true);
  assert.equal(harness.controller.getState().paused, false);
  assert.equal(harness.scheduler.activeCount, 1);
  harness.controller.destroy();
});

test("drag release resumes from the exact dropped native position", () => {
  const harness = createHarness();
  harness.controller.start(1);
  harness.controller.pause("drag");
  harness.bounds = { ...harness.bounds, x: 555, y: 275 };
  assert.equal(harness.controller.resume("drag"), true);
  assert.deepEqual(harness.bounds, { x: 555, y: 275, width: 240, height: 260 });
  assert.equal(harness.scheduler.activeCount, 1);
  harness.scheduler.advance(100);
  assert.ok(harness.bounds.x > 555);
  assert.equal(harness.scheduler.activeCount, 1);
  harness.controller.destroy();
});

test("pause and resume preserve position and do not run competing loops", () => {
  const harness = createHarness();
  harness.controller.start(1);
  harness.scheduler.advance(300);
  const pausedAt = harness.bounds;
  assert.equal(harness.controller.pause(), true);
  assert.equal(harness.scheduler.activeCount, 0);
  harness.scheduler.advance(2000);
  assert.deepEqual(harness.bounds, pausedAt);
  assert.equal(harness.controller.resume(), true);
  assert.equal(harness.scheduler.activeCount, 1);
  harness.scheduler.advance(250);
  assert.ok(harness.bounds.x > pausedAt.x);
  harness.controller.destroy();
});

test("vertical position is clamped to the primary display work area", () => {
  const harness = createHarness();
  harness.controller.start(1);
  harness.bounds = { ...harness.bounds, y: -500 };
  harness.scheduler.advance(33);
  assert.equal(harness.bounds.y, harness.area.y);
  harness.bounds = { ...harness.bounds, y: 9999 };
  harness.scheduler.advance(33);
  assert.equal(harness.bounds.y, harness.area.y + harness.area.height - harness.bounds.height);
  harness.controller.destroy();
});

test("reversing direction changes travel without moving to another display", () => {
  const harness = createHarness();
  harness.controller.start(1);
  harness.scheduler.advance(300);
  const before = harness.bounds.x;
  assert.equal(harness.controller.setDirection(-1), true);
  harness.scheduler.advance(250);
  assert.ok(harness.bounds.x < before);
  assert.equal(harness.controller.getState().direction, -1);
  harness.controller.destroy();
});

test("roaming remains suspended off the primary display and resumes after returning", () => {
  const harness = createHarness();
  harness.controller.start(1);
  harness.controller.pause();
  harness.bounds = { ...harness.bounds, x: 1200 };
  assert.equal(harness.controller.resume(), true);
  assert.equal(harness.controller.getState().active, true);
  assert.equal(harness.controller.getState().paused, true);
  assert.equal(harness.scheduler.activeCount, 0);
  harness.bounds = { ...harness.bounds, x: 200 };
  assert.equal(harness.controller.resume("display"), true);
  assert.equal(harness.controller.getState().paused, false);
  assert.equal(harness.scheduler.activeCount, 1);
  harness.controller.destroy();
});

test("invalid window bounds and primary work areas are rejected before movement", () => {
  const invalidBounds = createHarness();
  invalidBounds.bounds = { ...invalidBounds.bounds, x: NaN };
  assert.throws(() => invalidBounds.controller.start(1), /window bounds/);
  invalidBounds.controller.destroy();

  const invalidArea = createWindowRoamingController({
    getWindowBounds: () => ({ x: 0, y: 0, width: 240, height: 260 }),
    getPrimaryDisplayWorkArea: () => ({ x: 0, y: 0, width: 0, height: 800 }),
    setWindowPosition() {},
    width: 240,
    height: 260
  });
  assert.throws(() => invalidArea.start(1), /work area/);
  invalidArea.destroy();
});

test("invalid directions and invalid configuration are rejected", () => {
  const harness = createHarness();
  assert.equal(harness.controller.start(0), false);
  assert.equal(harness.controller.start("right"), false);
  assert.equal(harness.controller.setDirection(2), false);
  assert.throws(() => createWindowRoamingController({
    getWindowBounds: () => ({ x: 0, y: 0, width: 10, height: 10 }),
    getPrimaryDisplayWorkArea: () => ({ x: 0, y: 0, width: 100, height: 100 }),
    setWindowPosition() {},
    width: 10,
    height: 10,
    config: { speedPxPerSecond: 0, updateIntervalMs: 33, hiddenDurationMs: 100 }
  }), /configuration/);
  harness.controller.destroy();
});

test("stopping while hidden cancels the return timer and restores renderer visibility", () => {
  const harness = createHarness();
  harness.bounds = { ...harness.bounds, x: 660 };
  harness.controller.start(1);
  harness.scheduler.advance(3100);
  assert.equal(harness.controller.getState().hidden, true);
  assert.equal(harness.controller.stop(), true);
  assert.equal(harness.scheduler.activeCount, 0);
  assert.deepEqual(harness.visibility, [true, false]);
  harness.controller.destroy();
});
