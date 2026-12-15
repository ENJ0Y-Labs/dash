import test from "node:test";
import assert from "node:assert/strict";
import { createPersonalityView } from "../src/scripts/personality/personality-view.mjs";
import { createPersonalityCoordinator } from "../src/scripts/personality/personality-coordinator.mjs";

function createElement() {
  return {
    textContent: "",
    value: 0,
    attributes: new Map(),
    setAttribute(name, value) { this.attributes.set(name, String(value)); },
    removeAttribute(name) { this.attributes.delete(name); }
  };
}

function createDocument() {
  const controls = new Map();
  for (const attribute of ["energy", "hunger", "happiness"]) {
    controls.set(`[data-personality-value="${attribute}"]`, createElement());
    controls.set(`[data-personality-meter="${attribute}"]`, createElement());
  }
  const root = { querySelector: (selector) => controls.get(selector) ?? null };
  return {
    controls,
    querySelector: (selector) => selector === "#personality-status" ? root : null
  };
}

function read(documentRef, attribute) {
  return {
    value: documentRef.controls.get(`[data-personality-value="${attribute}"]`).textContent,
    meter: documentRef.controls.get(`[data-personality-meter="${attribute}"]`)
  };
}

test("renders the coordinator's initial state immediately on a 0-100 scale", () => {
  const coordinator = createPersonalityCoordinator({ initialTimestamp: 0 });
  const documentRef = createDocument();
  const view = createPersonalityView({ coordinator, documentRef });

  assert.equal(read(documentRef, "energy").value, "80");
  assert.equal(read(documentRef, "energy").meter.value, 80);
  assert.equal(read(documentRef, "hunger").value, "20");
  assert.equal(read(documentRef, "happiness").value, "70");
  assert.equal(read(documentRef, "happiness").meter.attributes.get("aria-valuenow"), "70");

  view.destroy();
  coordinator.destroy();
});

test("updates the view from coordinator feeding and petting publications", () => {
  const coordinator = createPersonalityCoordinator({ initialTimestamp: 0 });
  const documentRef = createDocument();
  const view = createPersonalityView({ coordinator, documentRef });

  coordinator.applyAction({ eventId: "feed-1", type: "feeding", timestamp: 0 });
  assert.equal(read(documentRef, "hunger").value, "0");
  assert.equal(read(documentRef, "hunger").meter.attributes.get("aria-valuetext"), "0 out of 100");

  coordinator.applyAction({ eventId: "pet-1", type: "successful-petting", timestamp: 0 });
  assert.equal(read(documentRef, "energy").value, "80");
  assert.equal(read(documentRef, "hunger").value, "0");
  assert.equal(read(documentRef, "happiness").value, "75");

  view.destroy();
  coordinator.destroy();
});

test("unavailable values do not render invalid numbers or corrupt the meters", () => {
  let listener;
  const coordinator = {
    getState: () => ({ energy: 80, hunger: 20, happiness: 70 }),
    subscribe(callback) { listener = callback; return () => { listener = null; }; }
  };
  const documentRef = createDocument();
  const view = createPersonalityView({ coordinator, documentRef });

  listener({ energy: Number.NaN, hunger: 120, happiness: 45.6 });

  assert.equal(read(documentRef, "energy").value, "--");
  assert.equal(read(documentRef, "energy").meter.value, 0);
  assert.equal(read(documentRef, "energy").meter.attributes.get("aria-valuetext"), "Unavailable");
  assert.equal(read(documentRef, "hunger").value, "--");
  assert.equal(read(documentRef, "happiness").value, "46");
  assert.equal(read(documentRef, "happiness").meter.value, 46);

  view.destroy();
});

test("destroy unsubscribes once and ignores any late notification", () => {
  let listener;
  let unsubscribeCount = 0;
  const coordinator = {
    getState: () => ({ energy: 80, hunger: 20, happiness: 70 }),
    subscribe(callback) {
      listener = callback;
      return () => { unsubscribeCount += 1; };
    }
  };
  const documentRef = createDocument();
  const view = createPersonalityView({ coordinator, documentRef });

  view.destroy();
  view.destroy();
  listener({ energy: 10, hunger: 90, happiness: 5 });

  assert.equal(unsubscribeCount, 1);
  assert.equal(read(documentRef, "energy").value, "80");
});

test("rejects missing coordinator or incomplete status markup", () => {
  assert.throws(() => createPersonalityView({ coordinator: null, documentRef: createDocument() }), /coordinator/i);
  assert.throws(() => createPersonalityView({
    coordinator: { getState: () => ({}), subscribe: () => () => {} },
    documentRef: { querySelector: () => ({ querySelector: () => null }) }
  }), /elements/i);
});
