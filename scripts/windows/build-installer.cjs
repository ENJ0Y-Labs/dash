"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const repositoryRoot = path.resolve(__dirname, "../..");
const builderCli = path.join(
  repositoryRoot,
  "tools",
  "packaging",
  "node_modules",
  "electron-builder",
  "cli.js"
);

if (!fs.existsSync(builderCli)) {
  console.error("Electron Builder is not installed. Run npm ci --prefix tools/packaging first.");
  process.exit(1);
}

const result = spawnSync(
  process.execPath,
  [builderCli, "--win", "nsis", "--publish", "never"],
  {
    cwd: repositoryRoot,
    stdio: "inherit",
    windowsHide: true
  }
);

if (result.error) {
  console.error("Could not start Electron Builder:", result.error);
  process.exit(1);
}

process.exitCode = Number.isInteger(result.status) ? result.status : 1;
