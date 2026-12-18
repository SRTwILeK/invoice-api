// The browser test harness: a browser that never becomes ready must fail the run, not hang it.

import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { it } from "node:test";
import { Browser } from "./e2e/browser.ts";

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

it("stops a browser that does not start, after one more attempt", { skip: process.platform === "win32" ? "uses a script with a shebang" : false }, async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "fake-browser-"));
  try {
    const pids = path.join(dir, "pids");
    const fake = path.join(dir, "browser");
    writeFileSync(fake, `#!/bin/sh\necho $$ >> "${pids}"\nexec sleep 60\n`);
    chmodSync(fake, 0o755);
    await assert.rejects(Browser.launch(fake, 1500), /did not start/);
    const started = readFileSync(pids, "utf8").trim().split("\n").map(Number);
    assert.equal(started.length, 2, "one retry");
    const end = Date.now() + 5000;
    while (started.some(alive) && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(started.filter(alive), [], "no process is left");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
