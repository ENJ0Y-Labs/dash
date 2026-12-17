import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { APPLICATION_ID, LEGACY_USER_DATA_DIRECTORY, configureAppIdentity } =
  require("../electron/app-identity.cjs");

test("Windows product identity preserves the pre-branding userData directory", () => {
  const calls = [];
  const app = {
    getPath(name) {
      assert.equal(name, "appData");
      return path.join("C:", "Users", "DashUser", "AppData", "Roaming");
    },
    setPath(name, value) { calls.push(["setPath", name, value]); },
    setAppUserModelId(value) { calls.push(["setAppUserModelId", value]); }
  };

  const result = configureAppIdentity({ app, path, platform: "win32" });
  assert.equal(result.applicationId, APPLICATION_ID);
  assert.equal(result.userDataPath, path.join(
    "C:", "Users", "DashUser", "AppData", "Roaming", LEGACY_USER_DATA_DIRECTORY
  ));
  assert.deepEqual(calls, [
    ["setPath", "userData", result.userDataPath],
    ["setAppUserModelId", APPLICATION_ID]
  ]);
});

test("non-Windows platforms keep the same data directory without a Windows identity", () => {
  const calls = [];
  const app = {
    getPath: () => "/home/dash/.config",
    setPath: (...args) => calls.push(args),
    setAppUserModelId: (...args) => calls.push(args)
  };

  const result = configureAppIdentity({ app, path, platform: "linux" });
  assert.equal(result.userDataPath, path.join("/home/dash/.config", "dash-desktop-pet"));
  assert.deepEqual(calls, [["userData", result.userDataPath]]);
});

test("invalid dependencies are rejected", () => {
  assert.throws(() => configureAppIdentity({ app: null, path }), /Electron app/);
  assert.throws(() => configureAppIdentity({
    app: { getPath() {}, setPath() {} },
    path: null
  }), /path module/);
});

test("an explicit user-data-dir switch is preserved for isolated test profiles", () => {
  const calls = [];
  const customPath = path.join("C:", "Temp", "dash-smoke-profile");
  const app = {
    commandLine: { hasSwitch: (name) => name === "user-data-dir" },
    getPath(name) {
      return name === "userData" ? customPath : path.join("C:", "Users", "DashUser", "AppData", "Roaming");
    },
    setPath: (...args) => calls.push(["setPath", ...args]),
    setAppUserModelId: (...args) => calls.push(["setAppUserModelId", ...args])
  };

  const result = configureAppIdentity({ app, path, platform: "win32" });
  assert.equal(result.userDataPath, customPath);
  assert.deepEqual(calls, [["setAppUserModelId", APPLICATION_ID]]);
});
