const assert = require("node:assert/strict");
const test = require("node:test");

test("US radar worker lock treats a dead owner process as stale", async () => {
  const { createRunLock } = await import("../us-company/worker/us-company-radar-worker-lock.mjs");
  const lock = createRunLock({
    lockFile: "/virtual/us-radar.lock",
    readText: async () => JSON.stringify({
      pid: 12345,
      at: new Date().toISOString()
    }),
    isProcessAlive: () => false
  });

  assert.equal(await lock.isStaleLock(), true);
});

test("US radar worker lock preserves a recent live owner", async () => {
  const { createRunLock } = await import("../us-company/worker/us-company-radar-worker-lock.mjs");
  const lock = createRunLock({
    lockFile: "/virtual/us-radar.lock",
    readText: async () => JSON.stringify({
      pid: 12345,
      at: new Date().toISOString()
    }),
    isProcessAlive: () => true
  });

  assert.equal(await lock.isStaleLock(), false);
});

test("US radar worker lock acquires, writes metadata, and releases resources", async () => {
  const { createRunLock } = await import("../us-company/worker/us-company-radar-worker-lock.mjs");
  const events = [];
  let stored;
  const handle = {
    writeFile: async (value) => { stored = value; events.push(["write", JSON.parse(value)]); },
    close: async () => events.push(["close"])
  };
  const lock = createRunLock({
    lockFile: "/virtual/us-radar.lock",
    readText: async () => stored,
    openFile: async (path, mode) => {
      events.push(["open", path, mode]);
      return handle;
    },
    removeFile: async (path) => events.push(["remove", path])
  });

  const release = await lock.acquireRunLock("scheduled");
  assert.equal(typeof release, "function");
  assert.deepEqual(events[0], ["open", "/virtual/us-radar.lock", "wx"]);
  assert.equal(events[1][0], "write");
  assert.equal(events[1][1].pid, process.pid);
  assert.equal(events[1][1].reason, "scheduled");

  await release();
  assert.deepEqual(events.slice(-2), [["close"], ["remove", "/virtual/us-radar.lock"]]);
});

test("US radar worker lock skips acquisition when a live owner holds the lock", async () => {
  const { createRunLock } = await import("../us-company/worker/us-company-radar-worker-lock.mjs");
  const logs = [];
  const lock = createRunLock({
    lockFile: "/virtual/us-radar.lock",
    openFile: async () => {
      const error = new Error("exists");
      error.code = "EEXIST";
      throw error;
    },
    readText: async () => JSON.stringify({ pid: 12345, at: new Date().toISOString() }),
    isProcessAlive: () => true,
    log: (message) => logs.push(message)
  });

  assert.equal(await lock.acquireRunLock("scheduled"), null);
  assert.deepEqual(logs, ["skip reason=scheduled locked"]);
});

test("US radar worker lock removes a stale lock and retries acquisition", async () => {
  const { createRunLock } = await import("../us-company/worker/us-company-radar-worker-lock.mjs");
  let opens = 0;
  let removals = 0;
  let stored = "{malformed";
  const lock = createRunLock({
    lockFile: "/virtual/us-radar.lock",
    openFile: async () => {
      opens += 1;
      if (opens === 1) {
        const error = new Error("exists");
        error.code = "EEXIST";
        throw error;
      }
      return {
        writeFile: async (value) => { stored = value; },
        close: async () => {}
      };
    },
    readText: async () => stored,
    statFile: async () => ({ mtimeMs: 0 }),
    removeFile: async () => {
      removals += 1;
    }
  });

  const release = await lock.acquireRunLock("manual");
  assert.equal(typeof release, "function");
  assert.equal(opens, 2);
  assert.equal(removals, 1);
  await release();
  assert.equal(removals, 2);
});

test("US radar worker lock surfaces stale lock removal failures without retrying forever", async () => {
  const { createRunLock } = await import("../us-company/worker/us-company-radar-worker-lock.mjs");
  const logs = [];
  let opens = 0;
  const lock = createRunLock({
    lockFile: "/virtual/us-radar.lock",
    openFile: async () => {
      opens += 1;
      const error = new Error("exists");
      error.code = "EEXIST";
      throw error;
    },
    readText: async () => "{malformed",
    statFile: async () => ({ mtimeMs: 0 }),
    removeFile: async () => {
      throw new Error("permission denied");
    },
    log: (message) => logs.push(message)
  });

  await assert.rejects(lock.acquireRunLock("scheduled"), /permission denied/);
  assert.equal(opens, 1);
  assert.match(logs[0], /stale-lock-remove-failed/);
});

test("US radar lock never expires a live owner merely because its task is long", async () => {
  const { createRunLock } = await import("../us-company/worker/us-company-radar-worker-lock.mjs");
  const lock = createRunLock({
    lockFile: "/virtual/lock", staleMs: 100,
    readText: async () => JSON.stringify({ pid: 10, at: "2000-01-01T00:00:00Z" }),
    isProcessAlive: () => true
  });
  assert.equal(await lock.isStaleLock(), false);
});

test("US radar old release and repeated release preserve a different owner's lock", async () => {
  const { createRunLock } = await import("../us-company/worker/us-company-radar-worker-lock.mjs");
  let stored;
  let closes = 0;
  const lock = createRunLock({
    lockFile: "/virtual/lock", createToken: () => "old",
    openFile: async () => ({ writeFile: async (raw) => { stored = raw; }, close: async () => { closes += 1; } }),
    readText: async () => stored,
    removeFile: async () => assert.fail("must not remove new owner")
  });
  const release = await lock.acquireRunLock("test");
  stored = JSON.stringify({ pid: process.pid, token: "new" });
  await release();
  await release();
  assert.equal(closes, 1);
});

test("US radar lock preserves fresh incomplete metadata and surfaces unreadable owners", async () => {
  const { createRunLock } = await import("../us-company/worker/us-company-radar-worker-lock.mjs");
  const lock = createRunLock({
    lockFile: "/virtual/lock", now: () => 1000,
    readText: async () => "", statFile: async () => ({ mtimeMs: 999 })
  });
  assert.equal(await lock.isStaleLock(), false);
  const unreadable = createRunLock({
    lockFile: "/virtual/lock",
    readText: async () => { throw Object.assign(new Error("permission denied"), { code: "EACCES" }); }
  });
  await assert.rejects(unreadable.isStaleLock(), /permission denied/);
});
