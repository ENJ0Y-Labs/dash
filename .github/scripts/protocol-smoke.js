"use strict";

// Exercises the registered Electron app:// protocol handler through net.fetch.
// Files are created temporarily under src/ and removed in a finally block.
const { net } = require("electron");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");

module.exports = async function runProtocolChecks(record, repoRoot) {
  const srcRoot = path.join(repoRoot, "src");
  const outsideRoot = await fs.mkdtemp(path.join(os.tmpdir(), "dash-protocol-outside-"));
  const suffix = `protocol-test-${process.pid}-${Date.now()}`;
  const validName = `${suffix}.txt`;
  const missingName = `${suffix}-missing.txt`;
  const symlinkName = `${suffix}-escape.txt`;
  const validPath = path.join(srcRoot, validName);
  const outsidePath = path.join(outsideRoot, "secret.txt");
  const symlinkPath = path.join(srcRoot, symlinkName);

  const test = async (id, name, fn) => {
    try {
      const result = await fn();
      record(id, name, result.pass ? "PASS" : "FAIL", result.detail || "");
    } catch (error) {
      record(id, name, "FAIL", error && error.message ? error.message : error);
    }
  };

  try {
    await fs.writeFile(validPath, "dash-protocol-ok", "utf8");
    await fs.writeFile(outsidePath, "outside-src-secret", "utf8");
    try {
      await fs.symlink(outsidePath, symlinkPath, "file");
    } catch (error) {
      record("protocol-symlink-setup", "Create external-file symlink for traversal test", "FAIL", error.message);
    }

    await test("protocol-valid-file", "Protocol serves a valid file", async () => {
      const response = await net.fetch(`app://dash/${validName}`);
      const body = await response.text();
      return { pass: response.status === 200 && body === "dash-protocol-ok", detail: `status=${response.status} body=${body}` };
    });

    await test("protocol-mime", "Protocol returns the correct HTML MIME type", async () => {
      const response = await net.fetch("app://dash/index.html");
      return { pass: response.status === 200 && response.headers.get("content-type")?.startsWith("text/html"), detail: `status=${response.status} type=${response.headers.get("content-type")}` };
    });

    await test("protocol-head", "Protocol supports HEAD without a response body", async () => {
      const response = await net.fetch("app://dash/index.html", { method: "HEAD" });
      const body = await response.text();
      return { pass: response.status === 200 && body.length === 0, detail: `status=${response.status} bodyLength=${body.length}` };
    });

    await test("protocol-method", "Protocol rejects methods other than GET and HEAD", async () => {
      const response = await net.fetch("app://dash/index.html", { method: "POST" });
      return { pass: response.status === 405 && response.headers.get("allow") === "GET, HEAD", detail: `status=${response.status} allow=${response.headers.get("allow")}` };
    });

    await test("protocol-missing", "Protocol returns 404 for a missing file", async () => {
      const response = await net.fetch(`app://dash/${missingName}`);
      return { pass: response.status === 404, detail: `status=${response.status}` };
    });

    await test("protocol-directory", "Protocol rejects directory requests", async () => {
      const response = await net.fetch("app://dash/styles");
      return { pass: response.status === 404, detail: `status=${response.status}` };
    });

    await test("protocol-encoded-traversal", "Protocol blocks encoded path traversal", async () => {
      const response = await net.fetch("app://dash/%2e%2e%2fpackage.json");
      return { pass: response.status === 403, detail: `status=${response.status}` };
    });

    await test("protocol-malformed-path", "Protocol rejects malformed percent encoding", async () => {
      let status = null;
      try {
        const response = await net.fetch("app://dash/%E0%A4%A");
        status = response.status;
      } catch {
        // Chromium may reject malformed URLs before dispatching the protocol.
      }
      return { pass: status === 400 || status === null, detail: status === null ? "rejected before handler dispatch" : `status=${status}` };
    });

    await test("protocol-wrong-host", "Protocol rejects wrong hosts and ports", async () => {
      const wrongHost = await net.fetch("app://other/index.html");
      const wrongPort = await net.fetch("app://dash:8080/index.html");
      return { pass: wrongHost.status === 404 && wrongPort.status === 404, detail: `wrongHost=${wrongHost.status} wrongPort=${wrongPort.status}` };
    });

    await test("protocol-symlink-escape", "Protocol blocks symlinks escaping src/", async () => {
      try {
        await fs.lstat(symlinkPath);
      } catch {
        return { pass: false, detail: "symlink was not created; platform permissions prevented the test" };
      }
      const response = await net.fetch(`app://dash/${symlinkName}`);
      return { pass: response.status === 403, detail: `status=${response.status}` };
    });
  } finally {
    await fs.rm(validPath, { force: true }).catch(() => {});
    await fs.rm(symlinkPath, { force: true }).catch(() => {});
    await fs.rm(outsideRoot, { recursive: true, force: true }).catch(() => {});
  }
};
