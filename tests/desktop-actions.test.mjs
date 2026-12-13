import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { isTrustedNoPayloadAction } = require("../electron/desktop-actions.cjs");

function trustedContext() {
  const mainFrame = { url: "app://dash/index.html" };
  const webContents = { mainFrame };
  const mainWindow = { webContents, isDestroyed: () => false };
  return {
    mainWindow,
    event: { sender: webContents, senderFrame: mainFrame }
  };
}

test("trusted top-level Dash sender may invoke a no-payload desktop action", () => {
  const { mainWindow, event } = trustedContext();
  assert.equal(isTrustedNoPayloadAction(event, mainWindow, []), true);
});

test("exit action rejects renderer-controlled arguments", () => {
  const { mainWindow, event } = trustedContext();
  assert.equal(isTrustedNoPayloadAction(event, mainWindow, ["extra"]), false);
  assert.equal(isTrustedNoPayloadAction(event, mainWindow, [{ command: "quit" }]), false);
});

test("exit action rejects untrusted, subframe, and destroyed-window senders", () => {
  const { mainWindow, event } = trustedContext();
  assert.equal(isTrustedNoPayloadAction({ sender: {}, senderFrame: event.senderFrame }, mainWindow, []), false);
  assert.equal(isTrustedNoPayloadAction({
    sender: event.sender,
    senderFrame: { url: "app://dash/index.html" }
  }, mainWindow, []), false);
  assert.equal(isTrustedNoPayloadAction(event, { ...mainWindow, isDestroyed: () => true }, []), false);
  assert.equal(isTrustedNoPayloadAction(null, mainWindow, []), false);
});
