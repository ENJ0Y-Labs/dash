"use strict";

// CI driver for the Windows smoke test. Plain Node, no dependencies.
//
// 1. Starts the harness (which loads the real electron/main.js) as the first instance.
// 2. Once the harness reports ready, starts a second copy of the real app
//    (`electron .`) with the same --user-data-dir and checks that it exits at once.
// 3. Waits for the first instance to shut down and checks its exit code.
// 4. Merges everything into results.json / summary.md and fails on any FAIL.

const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const repoRoot = path.resolve(__dirname, "../..");
const outDir = path.resolve(process.env.DASH_SMOKE_OUT || path.join(repoRoot, "test-output"));
const extraArgs = (process.env.DASH_SMOKE_EXTRA_ARGS || "").split(/\s+/).filter(Boolean);

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "dash-smoke-"));
const electronPath = require("electron");

const driverChecks = [];
function record(id, name, status, detail = "") {
  driverChecks.push({ id, name, status, detail: String(detail) });
  console.log(`[driver] ${status.padEnd(4)} ${id} - ${name}${detail ? ` (${detail})` : ""}`);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function launch(name, args, extraEnv = {}) {
  const logPath = path.join(outDir, `${name}.log`);
  const fd = fs.openSync(logPath, "w");
  const env = { ...process.env, ELECTRON_ENABLE_LOGGING: "1", DASH_SMOKE_OUT: outDir, ...extraEnv };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(electronPath, args, { cwd: repoRoot, env, stdio: ["ignore", fd, fd] });
  const state = { child, exited: false, code: null, signal: null, startedAt: Date.now() };
  state.promise = new Promise((resolve) => {
    child.on("exit", (code, signal) => {
      state.exited = true;
      state.code = code;
      state.signal = signal;
      state.elapsedMs = Date.now() - state.startedAt;
      resolve(state);
    });
    child.on("error", (error) => {
      state.exited = true;
      state.code = -1;
      state.error = error.message;
      resolve(state);
    });
  });
  return state;
}

function killTree(state) {
  if (!state || state.exited || !state.child.pid) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(state.child.pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    try {
      state.child.kill("SIGKILL");
    } catch {
      /* already gone */
    }
  }
}

async function withTimeout(state, ms) {
  const timer = sleep(ms).then(() => ({ timedOut: true }));
  const result = await Promise.race([state.promise.then(() => ({ timedOut: false })), timer]);
  return result.timedOut;
}

async function main() {
  const baseArgs = [`--user-data-dir=${userDataDir}`, ...extraArgs];
  const primary = launch("primary", [path.join(__dirname, "smoke-main.js"), ...baseArgs]);
  const readyFile = path.join(outDir, "primary-ready");

  // Wait for the harness to finish its window checks.
  const readyDeadline = Date.now() + 90000;
  while (!fs.existsSync(readyFile) && !primary.exited && Date.now() < readyDeadline) {
    await sleep(250);
  }
  const ready = fs.existsSync(readyFile);
  record("primary-ready", "Harness reached the single-instance stage", ready ? "PASS" : "FAIL", ready ? "" : primary.exited ? `primary exited early with code ${primary.code}` : "timed out after 90s");

  if (ready) {
    const second = launch("second", [".", ...baseArgs]);
    const secondTimedOut = await withTimeout(second, 30000);
    if (secondTimedOut) killTree(second);
    record(
      "second-instance-exits",
      "Second launch of the real app exits immediately with code 0",
      !secondTimedOut && second.code === 0 ? "PASS" : "FAIL",
      secondTimedOut ? "still running after 30s" : `exit code ${second.code} after ${second.elapsedMs}ms`
    );
    record(
      "first-survives-second",
      "First instance is still running after the second launch exited",
      !primary.exited ? "PASS" : "FAIL",
      primary.exited ? `primary already exited with code ${primary.code}` : "still running"
    );
  } else {
    record("second-instance-exits", "Second launch of the real app exits immediately with code 0", "SKIP", "harness never became ready");
  }

  const primaryTimedOut = await withTimeout(primary, 60000);
  if (primaryTimedOut) killTree(primary);
  record(
    "clean-shutdown",
    "First instance exits with code 0 after its window is closed",
    !primaryTimedOut && primary.code === 0 ? "PASS" : "FAIL",
    primaryTimedOut ? "still running 60s after window close" : `exit code ${primary.code}${primary.signal ? ` signal ${primary.signal}` : ""}`
  );

  // Restart the real application with the same user-data directory. The
  // dedicated harness verifies restoration inside the actual renderer.
  const restart = launch("restart", [path.join(__dirname, "smoke-main.js"), ...baseArgs], {
    DASH_SMOKE_RESTART: "1"
  });
  const restartTimedOut = await withTimeout(restart, 60000);
  if (restartTimedOut) killTree(restart);
  record(
    "restart-process-exits",
    "Fresh application process completes persistence restoration and exits cleanly",
    !restartTimedOut && restart.code === 0 ? "PASS" : "FAIL",
    restartTimedOut ? "still running after 60s" : `exit code ${restart.code}${restart.signal ? ` signal ${restart.signal}` : ""}`
  );

  // Merge harness results.
  let primaryResults = { meta: {}, checks: [] };
  let restartResults = { meta: {}, checks: [] };
  const resultsPath = path.join(outDir, "primary-results.json");
  if (fs.existsSync(resultsPath)) {
    primaryResults = JSON.parse(fs.readFileSync(resultsPath, "utf8"));
  } else {
    record("harness-results", "Harness wrote primary-results.json", "FAIL", "file missing");
  }
  const restartResultsPath = path.join(outDir, "restart-results.json");
  if (fs.existsSync(restartResultsPath)) {
    restartResults = JSON.parse(fs.readFileSync(restartResultsPath, "utf8"));
  } else {
    record("restart-harness-results", "Restart harness wrote restart-results.json", "FAIL", "file missing");
  }

  const all = [...primaryResults.checks, ...restartResults.checks, ...driverChecks];
  const counts = { PASS: 0, FAIL: 0, XFAIL: 0, SKIP: 0, INFO: 0 };
  for (const item of all) counts[item.status] = (counts[item.status] || 0) + 1;

  fs.writeFileSync(path.join(outDir, "results.json"), JSON.stringify({ meta: primaryResults.meta, counts, checks: all }, null, 2));

  const esc = (text) => String(text).replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
  const table = (items) => [
    "| Check | Detail |",
    "| --- | --- |",
    ...items.map((item) => `| ${esc(item.name)} | ${esc(item.detail)} |`),
    ""
  ];
  const byStatus = (status) => all.filter((item) => item.status === status);
  const display = primaryResults.meta.display;
  const lines = [
    "## Dash - Windows smoke test",
    "",
    `**${counts.PASS} passed, ${counts.FAIL} failed, ${counts.XFAIL} known gap(s), ${counts.SKIP} skipped (need a physical PC), ${counts.INFO} informational**`,
    "",
    `Environment: ${primaryResults.meta.platform || "?"} ${primaryResults.meta.arch || ""} (${primaryResults.meta.osRelease || "?"}), Electron ${primaryResults.meta.electron || "?"}, display ${display ? `${display.bounds.width}x${display.bounds.height} @${display.scaleFactor}x` : "?"}`,
    ""
  ];
  if (counts.FAIL > 0) lines.push("### FAILED checks", "", ...table(byStatus("FAIL")));
  if (counts.XFAIL > 0) {
    lines.push(
      "### Known gaps (expected failures, do not fail the build)",
      "",
      "The check ran and the gap is still present. It flips to PASS by itself once the fix lands.",
      "",
      ...table(byStatus("XFAIL"))
    );
  }
  lines.push(
    "### Skipped: NOT verified here, needs your physical Windows PC",
    "",
    ...table(byStatus("SKIP")),
    "### Informational (no pass/fail judgement)",
    "",
    ...table(byStatus("INFO")),
    `### Passed (${counts.PASS})`,
    "",
    ...table(byStatus("PASS")),
    "> **What this run does not prove.** A passing run shows that the window is created and configured as expected and that the single-instance and shutdown logic work on a Windows runner. It does **not** prove the window is visually transparent on a real desktop, that it stays above other applications, that it is hidden from the taskbar, or that placement and DPI scaling are right on your monitor. Those need a physical Windows PC. The captured PNGs are for human review only.",
    ""
  );
  const summary = lines.join("\n");
  fs.writeFileSync(path.join(outDir, "summary.md"), summary);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + "\n");

  console.log(`\nResult: ${counts.PASS} passed, ${counts.FAIL} failed, ${counts.XFAIL} known gap(s), ${counts.SKIP} skipped, ${counts.INFO} informational`);
  killTree(primary);
  fs.rmSync(userDataDir, { recursive: true, force: true });
  process.exit(counts.FAIL > 0 ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(2);
});
