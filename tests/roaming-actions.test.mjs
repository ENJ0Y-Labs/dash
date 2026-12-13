import test from "node:test";
import assert from "node:assert/strict";
import {
  isTrustedRoamingDirectionRequest,
  isTrustedRoamingReasonRequest,
  isTrustedRoamingNoPayloadAction
} from "../electron/roaming-actions.cjs";

function trustedContext() {
  const mainFrame = { url: "app://dash/index.html" };
  const webContents = { mainFrame };
  const mainWindow = { webContents, isDestroyed: () => false };
  return { mainWindow, event: { sender: webContents, senderFrame: mainFrame } };
}

test("only the trusted top-level Dash frame may start or change roaming direction", () => {
  const { mainWindow, event } = trustedContext();
  assert.equal(isTrustedRoamingDirectionRequest(event, mainWindow, [1]), true);
  assert.equal(isTrustedRoamingDirectionRequest(event, mainWindow, [-1]), true);
  assert.equal(isTrustedRoamingDirectionRequest({ sender: {}, senderFrame: event.senderFrame }, mainWindow, [1]), false);
  assert.equal(isTrustedRoamingDirectionRequest({
    sender: event.sender,
    senderFrame: { url: "app://dash/index.html" }
  }, mainWindow, [1]), false);
  assert.equal(isTrustedRoamingDirectionRequest(event, { ...mainWindow, isDestroyed: () => true }, [1]), false);
});

test("direction IPC rejects invalid values, malformed payloads and extra arguments", () => {
  const { mainWindow, event } = trustedContext();
  for (const direction of [0, 2, -2, 1.5, "left", null, NaN, Infinity, {}, []]) {
    assert.equal(isTrustedRoamingDirectionRequest(event, mainWindow, [direction]), false);
  }
  assert.equal(isTrustedRoamingDirectionRequest(event, mainWindow, []), false);
  assert.equal(isTrustedRoamingDirectionRequest(event, mainWindow, [1, 2]), false);
});

test("pause and resume IPC accept only animation and hover reasons", () => {
  const { mainWindow, event } = trustedContext();
  assert.equal(isTrustedRoamingReasonRequest(event, mainWindow, ["animation"]), true);
  assert.equal(isTrustedRoamingReasonRequest(event, mainWindow, ["hover"]), true);
  assert.equal(isTrustedRoamingReasonRequest(event, mainWindow, []), false);
  assert.equal(isTrustedRoamingReasonRequest(event, mainWindow, ["drag"]), false);
  assert.equal(isTrustedRoamingReasonRequest(event, mainWindow, ["display"]), false);
  assert.equal(isTrustedRoamingReasonRequest(event, mainWindow, ["animation", "extra"]), false);
  assert.equal(isTrustedRoamingReasonRequest(null, mainWindow, ["animation"]), false);
});

test("stop IPC accepts no renderer-controlled payload", () => {
  const { mainWindow, event } = trustedContext();
  assert.equal(isTrustedRoamingNoPayloadAction(event, mainWindow, []), true);
  assert.equal(isTrustedRoamingNoPayloadAction(event, mainWindow, [1]), false);
  assert.equal(isTrustedRoamingNoPayloadAction(event, mainWindow, [{ x: 100, y: 100 }]), false);
  assert.equal(isTrustedRoamingNoPayloadAction(null, mainWindow, []), false);
});
