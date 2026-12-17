import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("application package and lockfile remain on the same SemVer release", async () => {
  const pkg = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
  const lock = JSON.parse(await readFile(path.join(root, "package-lock.json"), "utf8"));
  assert.equal(pkg.version, "0.1.0");
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[""].version, pkg.version);
  assert.equal(pkg.name, "dash-desktop-pet");
  assert.equal(pkg.productName, "Dash");
  assert.equal(pkg.author, "ENJ0Y-Labs");
  assert.equal(pkg.scripts["build:win"], "node scripts/windows/build-installer.cjs");

  const toolchain = JSON.parse(await readFile(path.join(root, "tools/packaging/package.json"), "utf8"));
  assert.equal(toolchain.devDependencies["electron-builder"], "26.18.1");
  assert.deepEqual(toolchain.overrides, {
    glob: "14.0.9",
    minimatch: "11.0.13",
    semver: "7.8.6",
    tar: "8.0.2"
  });

  const toolchainLock = JSON.parse(await readFile(path.join(root, "tools/packaging/package-lock.json"), "utf8"));
  assert.equal(toolchainLock.packages[""].devDependencies["electron-builder"], "26.18.1");
  assert.equal(toolchainLock.packages[""].dependencies, undefined);
  assert.equal(toolchainLock.packages["node_modules/glob"].version, "14.0.9");
  assert.equal(toolchainLock.packages["node_modules/minimatch"].version, "11.0.13");
  assert.equal(toolchainLock.packages["node_modules/semver"].version, "7.8.6");
  assert.equal(toolchainLock.packages["node_modules/tar"].version, "8.0.2");
});

test("Windows packaging targets a per-user x64 NSIS installer with ASAR", async () => {
  const config = await readFile(path.join(root, "electron-builder.yml"), "utf8");
  for (const expected of [
    "appId: com.enj0ylabs.dash",
    "productName: Dash",
    "asar: true",
    "target: nsis",
    "x64",
    "oneClick: false",
    "perMachine: false",
    "allowToChangeInstallationDirectory: true",
    "createDesktopShortcut: true",
    "createStartMenuShortcut: true",
    "deleteAppDataOnUninstall: false",
    'artifactName: "Dash Setup ${version}.${ext}"'
  ]) {
    assert.ok(config.includes(expected), `Missing packaging setting: ${expected}`);
  }
  assert.ok(config.includes("electron/**/*"));
  assert.ok(config.includes("src/**/*"));
  assert.ok(config.includes("!tests/**"));
  assert.ok(config.includes("!.github/**"));
  assert.ok(config.includes("!docs/**"));
});

test("release workflow preserves the exact installer filename on GitHub Releases", async () => {
  const workflow = await readFile(path.join(root, ".github/workflows/release.yml"), "utf8");
  assert.ok(workflow.includes('Replace(" ", ".")'));
  assert.ok(workflow.includes('gh api "repos/ENJ0Y-Labs/dash/releases/tags/$ReleaseTag"'));
  assert.ok(workflow.includes("gh api --method PATCH"));
  assert.ok(workflow.includes('label=$($Installer.Name)'));
  assert.ok(workflow.includes("$verifiedAsset.label -eq $Installer.Name"));
  assert.ok(workflow.includes("GitHub normalizes spaces to periods"));
  assert.ok(workflow.includes('name=$($Installer.Name)'));
  assert.ok(workflow.includes("Dash Setup 0.1.0.exe"));
});
