"use strict";
const { createHash } = require("node:crypto");
const { createReadStream } = require("node:fs");
const fs = require("node:fs/promises");
const path = require("node:path");
const { Cache } = require("../shared/cache.js");

function createLocalModelRevisionReader({ filesystem = fs, streamFile = createReadStream,
  cache = new Cache({ name: "local-model-file-digests", ttlMs: 3600000, maxSize: 4096 }),
  maxFiles = 4096, maxBytes = 64 * 1024 ** 3 } = {}) {
  async function snapshot(roots, signal) {
    const files = [], directories = new Set();
    let bytes = 0;
    async function visit(filename) {
      signal?.throwIfAborted();
      const resolved = await filesystem.realpath(filename);
      const stat = await filesystem.stat(resolved, { bigint: true });
      if (stat.isDirectory()) {
        if (directories.has(resolved)) throw new Error("Local model directory cycle or duplicate root");
        directories.add(resolved);
        if (directories.size > maxFiles) throw new Error("Local model revision exceeds inspection budget");
        for (const child of (await filesystem.readdir(resolved)).sort()) await visit(path.join(resolved, child));
      } else {
        if (!stat.isFile()) throw new Error("Local model revision requires regular files");
        bytes += Number(stat.size);
        if (files.length >= maxFiles || bytes > maxBytes) throw new Error("Local model revision exceeds inspection budget");
        files.push({ filename, resolved, stamp: [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].map(String) });
      }
    }
    for (const root of roots) await visit(root);
    return files;
  }
  async function readRevision(roots, { signal } = {}) {
    signal = signal ? AbortSignal.any([signal, AbortSignal.timeout(60000)]) : AbortSignal.timeout(60000);
    if (!Array.isArray(roots) || !roots.length) throw new Error("Local model revision roots required");
    const before = await snapshot(roots, signal);
    if (!before.length) throw new Error("Local model revision requires nonempty artifacts");
    const hashes = [];
    for (const file of before) {
      signal?.throwIfAborted();
      const key = JSON.stringify([file.resolved, file.stamp]);
      let digest = cache.get(key);
      if (!digest) {
        const hash = createHash("sha256");
        for await (const chunk of streamFile(file.resolved, { signal })) {
          signal?.throwIfAborted();
          hash.update(chunk);
        }
        digest = hash.digest("hex");
        cache.set(key, digest);
      }
      hashes.push([file.filename, file.resolved, digest]);
    }
    const after = await snapshot(roots, signal);
    signal?.throwIfAborted();
    if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error("Local model changed during revision inspection");
    return `sha256:${createHash("sha256").update(JSON.stringify(hashes)).digest("hex")}`;
  }
  readRevision.resolveModelPath = async (model, { signal } = {}) => {
    signal?.throwIfAborted();
    const resolved = path.resolve(model);
    if (path.isAbsolute(model) || model.startsWith(".")) return resolved;
    try {
      await filesystem.lstat(resolved);
      signal?.throwIfAborted();
      return resolved;
    } catch (error) {
      signal?.throwIfAborted();
      if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
      throw error;
    }
  };
  return readRevision;
}
module.exports = { createLocalModelRevisionReader };
