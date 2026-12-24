"use strict";

const path = require("node:path");
const { mkdir, readFile, readdir, rm, stat, writeFile } = require("node:fs/promises");

function createNodeFileStorage({
  pathModule = path,
  fs = { mkdir, readFile, readdir, rm, stat, writeFile }
} = {}) {
  return {
    join: (...parts) => pathModule.join(...parts),
    resolve: (...parts) => pathModule.resolve(...parts),
    async ensureDir(dirPath) {
      await fs.mkdir(dirPath, { recursive: true });
    },
    async readText(filePath, fallback = "") {
      try {
        return await fs.readFile(filePath, "utf8");
      } catch {
        return fallback;
      }
    },
    async readBuffer(filePath, fallback = null) {
      try {
        return await fs.readFile(filePath);
      } catch {
        return fallback;
      }
    },
    async readJson(filePath, fallback = null) {
      try {
        const text = await fs.readFile(filePath, "utf8");
        return text.trim() ? JSON.parse(text) : fallback;
      } catch {
        return fallback;
      }
    },
    async writeText(filePath, value) {
      await fs.writeFile(filePath, String(value), "utf8");
    },
    async writeBuffer(filePath, value) {
      await fs.writeFile(filePath, Buffer.isBuffer(value) ? value : Buffer.from(value || ""));
    },
    async writeJson(filePath, value) {
      await fs.writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
    },
    async removePath(filePath) {
      if (typeof fs.rm !== "function") return;
      await fs.rm(filePath, { recursive: true, force: true });
    },
    async listDirectories(dirPath, limit = 20) {
      try {
        const entries = await fs.readdir(dirPath, { withFileTypes: true });
        const dirs = await Promise.all(entries
          .filter((entry) => entry.isDirectory())
          .map(async (entry) => {
            const fullPath = pathModule.join(dirPath, entry.name);
            const info = await fs.stat(fullPath).catch(() => null);
            return { name: entry.name, path: fullPath, mtimeMs: info?.mtimeMs || 0 };
          }));
        return dirs.sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, limit);
      } catch {
        return [];
      }
    }
  };
}

module.exports = {
  createNodeFileStorage
};
