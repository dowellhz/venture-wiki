"use strict";

const path = require("node:path");
const defaultFileSystem = require("node:fs/promises");

function createContentObjectRetentionFileStore({ dataDir, fileSystem = defaultFileSystem }) {
  if (!dataDir) throw new TypeError("dataDir is required");
  const objectsRoot = path.join(dataDir, "objects");
  const quarantineRoot = path.join(objectsRoot, ".retention-quarantine");

  async function listLiveObjects() {
    const files = [];
    for (const kind of ["entries", "sources"]) {
      await walk(path.join(objectsRoot, kind), async (filePath, stats) => {
        const ref = toRef(filePath);
        if (!ref.split("/").some(part => part.startsWith(".pending-"))) {
          files.push(describe(ref, stats));
        }
      });
    }
    return files.sort(byRef);
  }

  async function listQuarantinedObjects() {
    const files = [];
    for (const kind of ["entries", "sources"]) {
      await walk(path.join(quarantineRoot, kind), async (filePath, stats) => {
        files.push(describe(path.join("objects", path.relative(quarantineRoot, filePath)), stats));
      });
    }
    return files.sort(byRef);
  }

  async function quarantineObject(ref, nowMs) {
    const live = resolveLive(ref);
    const quarantined = resolveQuarantine(ref);
    await fileSystem.mkdir(path.dirname(quarantined), { recursive: true });
    let linked = false;
    try {
      await fileSystem.link(live, quarantined);
      linked = true;
      const at = new Date(nowMs);
      await fileSystem.utimes(quarantined, at, at);
      await fileSystem.unlink(live);
      return { ok: true, ref };
    } catch (error) {
      if (linked) await fileSystem.unlink(quarantined).catch(() => {});
      if (error?.code === "ENOENT") return { ok: false, ref, reason: "missing" };
      if (error?.code === "EEXIST") return { ok: false, ref, reason: "quarantine-conflict" };
      throw error;
    }
  }

  async function deleteQuarantinedObject(ref) {
    try {
      await fileSystem.unlink(resolveQuarantine(ref));
      return { ok: true, ref };
    } catch (error) {
      if (error?.code === "ENOENT") return { ok: false, ref, reason: "missing" };
      throw error;
    }
  }

  async function walk(root, visit) {
    let entries;
    try { entries = await fileSystem.readdir(root, { withFileTypes: true }); }
    catch (error) { if (error?.code === "ENOENT") return; throw error; }
    for (const entry of entries) {
      const target = path.join(root, entry.name);
      if (entry.isDirectory()) await walk(target, visit);
      else if (entry.isFile()) await visit(target, await fileSystem.stat(target));
    }
  }

  function resolveLive(ref) {
    const normalized = normalizeRef(ref);
    const target = path.resolve(dataDir, normalized);
    if (!target.startsWith(`${path.resolve(objectsRoot)}${path.sep}`)) throw invalidRef();
    return target;
  }

  function resolveQuarantine(ref) {
    return path.join(quarantineRoot, normalizeRef(ref).slice("objects/".length));
  }

  function toRef(filePath) {
    return path.relative(dataDir, filePath).split(path.sep).join("/");
  }

  return { listLiveObjects, listQuarantinedObjects, quarantineObject, deleteQuarantinedObject };
}

function normalizeRef(value) {
  const ref = String(value || "").replace(/\\/g, "/").replace(/^\/+/, "");
  if (!/^objects\/(entries|sources)\/.+/.test(ref) || ref.split("/").some(part => part === ".." || part === ".")) {
    throw invalidRef();
  }
  return ref;
}

function invalidRef() {
  return Object.assign(new Error("Invalid content object reference"), { code: "CONTENT_OBJECT_REF_INVALID" });
}

function describe(ref, stats) {
  return { ref: String(ref).split(path.sep).join("/"), bytes: Number(stats.size), modifiedAtMs: Number(stats.mtimeMs) };
}
function byRef(left, right) { return left.ref.localeCompare(right.ref); }

module.exports = { createContentObjectRetentionFileStore, normalizeRef };
