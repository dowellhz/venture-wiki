import { open, readFile, stat, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";

export function createRunLock({
  lockFile,
  log = () => {},
  staleMs = 2 * 60 * 60 * 1000,
  openFile = open,
  readText = readFile,
  removeFile = unlink,
  statFile = stat,
  createToken = randomUUID,
  now = () => Date.now(),
  isProcessAlive = defaultIsProcessAlive
} = {}) {
  async function acquireRunLock(reason, reclaimed = false) {
    let handle = null;
    const token = createToken();
    try {
      handle = await openFile(lockFile, "wx");
      await handle.writeFile(JSON.stringify({ pid: process.pid, token, reason, at: new Date(now()).toISOString() }));
      let released = false;
      return async () => {
        if (released) return;
        released = true;
        await handle?.close().catch(() => {});
        const owner = await readLock();
        if (owner?.payload?.token === token) await removeIfUnchanged(owner);
      };
    } catch (error) {
      await handle?.close().catch(() => {});
      if (error?.code === "EEXIST") {
        const owner = await readLock();
        if (!reclaimed && (!owner || await isStaleOwner(owner))) {
          try {
            if (owner && !await removeIfUnchanged(owner)) return null;
          } catch (removeError) {
            log(`stale-lock-remove-failed reason=${reason} error=${removeError?.message || String(removeError)}`);
            throw removeError;
          }
          return acquireRunLock(reason, true);
        }
        log(`skip reason=${reason} locked`);
        return null;
      }
      throw error;
    }
  }

  async function isStaleLock() {
    const owner = await readLock();
    return !owner || isStaleOwner(owner);
  }

  async function readLock() {
    let raw;
    try {
      raw = await readText(lockFile, "utf-8");
    } catch (error) {
      if (error?.code === "ENOENT") return null;
      throw error;
    }
    try {
      return { raw, payload: JSON.parse(raw) };
    } catch {
      return { raw, payload: null };
    }
  }

  async function isStaleOwner(owner) {
    const ownerPid = Number(owner.payload?.pid);
    if (Number.isInteger(ownerPid) && ownerPid > 0) return !isProcessAlive(ownerPid);
    // A newly-created file may still be receiving its owner metadata.
    const info = await statFile(lockFile);
    return Number.isFinite(info.mtimeMs) && now() - info.mtimeMs > staleMs;
  }

  async function removeIfUnchanged(owner) {
    const current = await readLock();
    if (!current || current.raw !== owner.raw) return false;
    try {
      await removeFile(lockFile);
      return true;
    } catch (error) {
      if (error?.code === "ENOENT") return false;
      throw error;
    }
  }

  return {
    acquireRunLock,
    isStaleLock
  };
}

function defaultIsProcessAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code !== "ESRCH";
  }
}
