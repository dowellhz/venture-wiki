"use strict";

const { open, readFile, unlink } = require("node:fs/promises");

const { createAuditRecorder } = require("../shared/service-decorators.js");

function createWorkerRunLock(deps = {}) {
  const lockFile = deps.lockFile;
  const audit = createAuditRecorder(deps.appendAuditEvent);
  const log = deps.log || (() => {});
  const staleMs = Math.max(1, Number(deps.staleMs || 2 * 60 * 60 * 1000));
  const processId = Number(deps.processId || process.pid);

  async function acquire(reason, retried = false) {
    const payload = {
      pid: processId,
      reason,
      at: new Date().toISOString()
    };
    try {
      const handle = await open(lockFile, "wx");
      await handle.writeFile(JSON.stringify(payload));
      await handle.close();
      return async () => {
        try {
          const current = JSON.parse(await readFile(lockFile, "utf-8"));
          if (Number(current.pid) === processId) await unlink(lockFile);
        } catch {}
      };
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      const lock = await readLock();
      const lockedAt = Date.parse(lock.at || "");
      const stale = !Number.isFinite(lockedAt) || Date.now() - lockedAt > staleMs || !isProcessAlive(lock.pid);
      if (stale && !retried) {
        await unlink(lockFile).catch(() => {});
        await audit.record("financing.radar.lock.cleaned", {
          actor: "融资雷达后台",
          stalePid: lock.pid || "",
          staleReason: lock.reason || ""
        });
        return acquire(reason, true);
      }
      log(`skip reason=${reason} another run active pid=${lock.pid || "unknown"} reason=${lock.reason || "unknown"}`);
      return null;
    }
  }

  async function readLock() {
    try {
      return JSON.parse(await readFile(lockFile, "utf-8"));
    } catch {
      return {};
    }
  }

  return { acquire };
}

function isProcessAlive(pid) {
  const normalized = Number(pid);
  if (!Number.isFinite(normalized) || normalized <= 0) return false;
  try {
    process.kill(normalized, 0);
    return true;
  } catch {
    return false;
  }
}

module.exports = {
  createWorkerRunLock,
  isProcessAlive
};
