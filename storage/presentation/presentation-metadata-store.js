"use strict";

const path = require("node:path");
const crypto = require("node:crypto");
const defaultFs = require("node:fs/promises");

function createPresentationMetadataStore({ dataDir, readState = async () => ({}), fs = defaultFs } = {}) {
  const rootDir = path.join(String(dataDir || "data"), "objects", "presentations");

  async function readEntryPresentation(identity = {}) {
    if (!identity.artifactId) return null;
    return readMetadata(metadataPath(identity.artifactId));
  }

  async function readLatestEntryPresentation(entryId) {
    const records = (await readAll()).filter((record) => record.entryId === entryId);
    return records.sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")))[0] || null;
  }

  async function upsertEntryPresentation(record = {}) {
    if (!record.id) throw new TypeError("presentation metadata id required");
    const filePath = metadataPath(record.id);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await atomicWrite(filePath, record);
    return record;
  }

  async function markEntryPresentationsStale(entryId, options = {}) {
    let changed = 0;
    for (const record of await readAll()) {
      const isCurrent = record.contentRevision === options.exceptContentRevision
        && record.designVersion === options.exceptDesignVersion;
      if (record.entryId !== entryId || record.status === "stale" || isCurrent) continue;
      await upsertEntryPresentation({
        ...record,
        status: "stale",
        staleAt: options.staleAt || new Date().toISOString(),
        updatedAt: options.staleAt || new Date().toISOString()
      });
      changed += 1;
    }
    return { ok: true, changed };
  }

  async function readEntryPresentationCandidates({ limit = 1000 } = {}) {
    const state = await readState();
    return (state.entries || [])
      .filter((entry) => entry?.type === "速递" && entry.status === "已发布" && entry.renderMode === "markdown")
      .slice(0, Math.max(1, Number(limit) || 1000));
  }

  async function readAll() {
    let directories = [];
    try {
      directories = await fs.readdir(rootDir, { withFileTypes: true });
    } catch (error) {
      if (error?.code === "ENOENT") return [];
      throw error;
    }
    const records = await Promise.all(directories
      .filter((item) => item.isDirectory())
      .map((item) => readMetadata(path.join(rootDir, item.name, "metadata.json"))));
    return records.filter(Boolean);
  }

  async function readMetadata(filePath) {
    try {
      return JSON.parse(await fs.readFile(filePath, "utf8"));
    } catch (error) {
      if (error?.code === "ENOENT") return null;
      throw error;
    }
  }

  async function atomicWrite(filePath, record) {
    const temporaryPath = `${filePath}.${crypto.randomUUID()}.tmp`;
    await fs.writeFile(temporaryPath, `${JSON.stringify(record, null, 2)}\n`, "utf8");
    await fs.rename(temporaryPath, filePath);
  }

  function metadataPath(artifactId) {
    const id = String(artifactId || "").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 120);
    return path.join(rootDir, id, "metadata.json");
  }

  return {
    markEntryPresentationsStale,
    readEntryPresentation,
    readEntryPresentationCandidates,
    readLatestEntryPresentation,
    upsertEntryPresentation
  };
}

module.exports = { createPresentationMetadataStore };
