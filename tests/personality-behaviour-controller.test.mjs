import test from "node:test";
import assert from "node:assert/strict";
import { createPersonalityBehaviourController } from "../src/scripts/personality/personality-behaviour-controller.mjs";

function makeHarness({ state = "idle", personality = {}, roamingStart = async () => true, timings = {} } = {}) {
  let now = 0, id = 0;
  const jobs = new Map(), listeners = new Set(), errors = [], calls = [];
  let values = { energy: 80, hunger: 20, happiness: 70, ...personality };
  const coordinator = {
    getState: () => ({ ...values }),
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    update(next) { values = { ...values, ...next }; for (const fn of [...listeners]) fn(values); }
  };
  const animation = {
    state, oneShot: false, onStateChange: null,
    getCurrentState() { return this.state; },
    isPlayingOneShot() { return this.oneShot; },
    requestState(next) {
      if (this.oneShot || !["idle", "walk", "sleep"].includes(next)) return false;
      const previous = this.state; this.state = next; this.onStateChange?.(next, previous); return true;
    },
    playOnce(next) {
      if (this.oneShot || !["sleepStretch", "yawn", "stretch"].includes(next)) return false;
      const previous = this.state; this.state = next; this.oneShot = true; this.onStateChange?.(next, previous); return true;
    },
    finish(next) { const previous = this.state; this.state = next; this.oneShot = false; this.onStateChange?.(next, previous); }
  };
  const roaming = {
    start() { calls.push("start"); return roamingStart(); },
    stop() { calls.push("stop"); return true; }
  };
  const controller = createPersonalityBehaviourController({
    coordinator, animationController: animation, roamingController: roaming,
    getTimestamp: () => now,
    scheduler: {
      setTimeout(fn, delay) { const key = ++id; jobs.set(key, { fn, at: now + delay }); return key; },
      clearTimeout(key) { jobs.delete(key); }
    },
    onError: error => errors.push(error), timings
  });
  animation.onStateChange = (next, previous) => controller.handleAnimationStateChange(next, previous);
  function advance(ms, active = true) {
    if (active) now += ms;
    let count = 0;
    while (true) {
      const due = [...jobs.entries()].filter(([, job]) => job.at <= now).sort((a,b) => a[1].at-b[1].at)[0];
      if (!due) break;
      jobs.delete(due[0]); due[1].fn();
      if (++count > 100) throw new Error("Unexpected timer loop");
    }
  }
  return { controller, coordinator, animation, roaming, calls, errors, jobs, advance, get now() { return now; } };
}
const flush = async () => { await Promise.resolve(); await Promise.resolve(); };

test("manual override remains active through 119,999 ms and expires at exactly 120,000 ms", () => {
  const h = makeHarness(); h.controller.start(); h.controller.manualActivity("click");
  h.advance(119_999); assert.equal(h.animation.state, "idle");
  h.advance(1); assert.equal(h.animation.state, "idle");
  h.advance(60_000); assert.equal(h.animation.state, "walk");
});
test("autonomous walking starts at exactly 180,000 ms of eligible idle time", () => {
  const h = makeHarness(); h.controller.start();
  h.advance(179_999); assert.equal(h.animation.state, "idle");
  h.advance(1); assert.equal(h.animation.state, "walk");
});
test("ordinary autonomous walking stops at the exact 60,000 ms minimum after a stop condition", async () => {
  const h = makeHarness(); h.controller.start();
  h.advance(180_000); await flush();
  assert.equal(h.animation.state, "walk");
  h.advance(10_000);
  h.coordinator.update({ hunger: 70 });
  h.advance(49_999); assert.equal(h.animation.state, "walk");
  h.advance(1); assert.equal(h.animation.state, "idle");
});
test("manual walking is not stopped by autonomous stop thresholds", () => {
  const h = makeHarness({ state: "walk" }); h.controller.start();
  h.controller.handleAnimationStateChange("walk");
  h.coordinator.update({ hunger: 70, energy: 35 });
  assert.equal(h.animation.state, "walk");
});
test("critical rest interrupts walking before the ordinary minimum", async () => {
  const h = makeHarness({ state: "walk" }); h.controller.start();
  h.controller.handleAnimationStateChange("walk"); await flush();
  h.coordinator.update({ energy: 25 });
  assert.equal(h.animation.state, "sleepStretch");
  assert.equal(h.controller.getSleepOwnership(), "behaviour");
});
test("critical rest cannot interrupt an active manual override", () => {
  const h = makeHarness(); h.controller.start(); h.controller.manualActivity("petting");
  h.coordinator.update({ energy: 25 });
  assert.equal(h.animation.state, "idle");
});
test("manual sleep owns sleep and automatic waking cannot reverse it", () => {
  const h = makeHarness(); h.controller.start();
  assert.equal(h.controller.requestManualSleep(), true);
  assert.equal(h.controller.getSleepOwnership(), "manual");
  h.animation.finish("sleep");
  h.advance(120_000); h.coordinator.update({ energy: 100 }); h.controller.evaluate();
  assert.equal(h.animation.state, "sleep");
  assert.equal(h.controller.getSleepOwnership(), "manual");
});
test("initial sleep ownership is null and is not automatically reversed", () => {
  const h = makeHarness({ state: "sleep" }); h.controller.start();
  assert.equal(h.controller.getSleepOwnership(), null);
  h.coordinator.update({ energy: 100 }); h.controller.evaluate();
  assert.equal(h.animation.state, "sleep");
});
test("behaviour-owned sleep automatically wakes at energy 65 and clears ownership after wake", () => {
  const h = makeHarness({ personality: { energy: 25 } }); h.controller.start();
  assert.equal(h.animation.state, "sleepStretch");
  h.animation.finish("sleep");
  assert.equal(h.controller.getSleepOwnership(), "behaviour");
  h.coordinator.update({ energy: 65 });
  assert.equal(h.animation.state, "yawn");
  h.animation.finish("idle");
  assert.equal(h.controller.getSleepOwnership(), null);
});
test("manual wake clears sleep ownership only after the animation reaches idle", () => {
  const h = makeHarness({ state: "sleep" }); h.controller.start();
  h.controller.requestManualWake();
  assert.equal(h.controller.getSleepOwnership(), null);
  h.animation.finish("idle");
  assert.equal(h.controller.getSleepOwnership(), null);
});
test("one-shot playback blocks autonomous decisions until it finishes", () => {
  const h = makeHarness(); h.controller.start();
  h.animation.playOnce("stretch"); h.controller.evaluate();
  assert.equal(h.animation.state, "stretch");
});
test("suspension cancels the deadline and resume recalculates without duplicate timers", () => {
  const h = makeHarness(); h.controller.start();
  assert.equal(h.controller.suspend(), true); assert.equal(h.jobs.size, 0);
  h.advance(180_000, false); assert.equal(h.animation.state, "idle");
  h.controller.resume(); assert.equal(h.animation.state, "idle");
  h.advance(180_000); assert.equal(h.animation.state, "walk");
});
test("roaming start failure restores idle and reports the failure", async () => {
  const h = makeHarness({ roamingStart: async () => { throw new Error("native rejected"); } });
  h.controller.start(); h.advance(180_000); await flush();
  assert.equal(h.animation.state, "idle");
  assert.ok(h.errors.some(error => /native rejected/.test(error.message)));
});
test("stale asynchronous roaming acknowledgement cannot leave Dash walking", async () => {
  let resolveStart;
  const h = makeHarness({ state: "walk", roamingStart: () => new Promise(resolve => { resolveStart = resolve; }) });
  h.controller.start(); h.controller.handleAnimationStateChange("walk");
  h.animation.requestState("idle");
  resolveStart(true); await flush();
  assert.equal(h.animation.state, "idle");
  assert.ok(h.calls.filter(call => call === "stop").length >= 1);
});
test("destroy is idempotent, cancels timers and unsubscribes personality changes", () => {
  const h = makeHarness(); h.controller.start();
  assert.ok(h.jobs.size > 0);
  h.controller.destroy(); h.controller.destroy();
  assert.equal(h.jobs.size, 0);
  h.coordinator.update({ energy: 25 });
  assert.equal(h.animation.state, "idle");
});
test("manual commands and interaction reasons are validated", () => {
  const h = makeHarness(); h.controller.start();
  assert.throws(() => h.controller.manualActivity(""), TypeError);
  assert.equal(h.controller.manualActivity("keyboard"), true);
  assert.equal(h.controller.getManualOverrideUntil(), 120_000);
});
test("invalid timing configuration is rejected", () => {
  const h = makeHarness(); h.controller.destroy();
  assert.throws(() => makeHarness({ timings: { manualOverrideMs: 0 } }), RangeError);
});

test("repeated manual actions refresh the override from the latest active timestamp", () => {
  const h = makeHarness(); h.controller.start();
  h.controller.manualActivity("click");
  h.advance(60_000);
  h.controller.manualActivity("petting");
  assert.equal(h.controller.getManualOverrideUntil(), 180_000);
  h.advance(119_999); assert.equal(h.animation.state, "idle");
  h.advance(1); assert.equal(h.animation.state, "walk");
});
