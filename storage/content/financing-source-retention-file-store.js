"use strict";

const path = require("node:path");
const defaultFileSystem = require("node:fs/promises");
const { readBoundedFile } = require("../../shared/bounded-file-reader.js");
const {
  compactManualEvidenceSourceIntent,
  validateManualEvidenceSourceIntent
} = require("../../radar-company/manual-evidence-source-intent.js");
const {
  normalizeFinancingSourceRef
} = require("../../radar-company/financing-source-reference-service.js");

function createFinancingSourceRetentionFileStore({ dataDir, fileSystem = defaultFileSystem, readBytes = readBoundedFile }) {
  if (!dataDir) throw new TypeError("dataDir is required");
  const sourceRoot = path.join(dataDir, "financing-radar-sources");
  const quarantineRoot = path.join(sourceRoot, ".retention-quarantine");

  async function listLiveObjects() {
    return listFiles(sourceRoot, false);
  }

  async function listQuarantinedObjects() {
    return listFiles(quarantineRoot, true);
  }

  async function listProtectedReferences({ maxReferences = 100000 } = {}) {
    if (!Number.isSafeInteger(maxReferences) || maxReferences < 1 || maxReferences > 1000000) {
      throw Object.assign(new Error("Invalid financing source recovery reference limit"), {
        code: "FINANCING_SOURCE_RECOVERY_REFERENCE_LIMIT_INVALID"
      });
    }
    let entries;
    try { entries = await fileSystem.readdir(sourceRoot, { withFileTypes: true }); }
    catch (error) { if (error?.code === "ENOENT") return []; throw error; }
    const references = new Set();
    const recoveryFiles = entries.filter(entry => entry.isFile()
      && /^[a-f0-9]{64}\.(intent|retained)\.json$/.test(entry.name))
      .sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of recoveryFiles) {
      const bytes = await readBytes(path.join(sourceRoot, entry.name), 256 * 1024);
      const checked = validateManualEvidenceSourceIntent(JSON.parse(bytes.toString("utf8")));
      const expectedId = entry.name.slice(0, 64);
      if (!checked.ok || checked.intent.id !== expectedId) {
        throw Object.assign(new Error("来源恢复记录校验失败，停止正文清理"), {
          code: "FINANCING_SOURCE_RECOVERY_REFERENCE_INVALID",
          file: entry.name
        });
      }
      references.add(normalizeFinancingSourceRef(checked.intent.sourceSnapshot.ref));
      if (references.size > maxReferences) {
        throw Object.assign(new Error("来源恢复引用超过清理安全上限"), {
          code: "FINANCING_SOURCE_RECOVERY_REFERENCE_LIMIT_EXCEEDED",
          maxReferences
        });
      }
    }
    return [...references].sort();
  }

  async function listAcknowledgementCompactionCandidates({ minimumAgeMs, nowMs, limit, maxBytes } = {}) {
    if (![minimumAgeMs, nowMs, limit, maxBytes].every(Number.isSafeInteger)
      || minimumAgeMs < 86400000 || nowMs < 0 || limit < 1 || limit > 1000 || maxBytes < 1) {
      throw Object.assign(new Error("Invalid financing source acknowledgement retention options"), {
        code: "FINANCING_SOURCE_ACK_RETENTION_INVALID"
      });
    }
    let entries;
    try { entries = await fileSystem.readdir(sourceRoot, { withFileTypes: true }); }
    catch (error) { if (error?.code === "ENOENT") return { items: [], scanned: 0, limitReached: false }; throw error; }
    const retained = entries.filter(item => item.isFile() && /^[a-f0-9]{64}\.retained\.json$/.test(item.name))
      .sort((left, right) => left.name.localeCompare(right.name));
    const items = [];
    let selectedBytes = 0;
    for (const entry of retained) {
      const target = path.join(sourceRoot, entry.name);
      const stats = await fileSystem.stat(target);
      if (Number(stats.mtimeMs) > nowMs - minimumAgeMs) continue;
      const bytes = await readBytes(target, 256 * 1024);
      const checked = validateManualEvidenceSourceIntent(JSON.parse(bytes.toString("utf8")));
      if (!checked.ok || checked.intent.id !== entry.name.slice(0, 64)) {
        throw Object.assign(new Error("来源本地确认记录校验失败，停止压缩"), {
          code: "FINANCING_SOURCE_ACK_RETENTION_RECORD_INVALID",
          file: entry.name
        });
      }
      if (checked.intent.version !== 2) continue;
      if (items.length >= limit || selectedBytes + bytes.length > maxBytes) {
        return { items, scanned: retained.length, selectedBytes, limitReached: true };
      }
      items.push({ id: checked.intent.id, bytes: bytes.length, intent: checked.intent });
      selectedBytes += bytes.length;
    }
    return { items, scanned: retained.length, selectedBytes, limitReached: false };
  }

  async function compactAcknowledgementRecord(item) {
    const checked = validateManualEvidenceSourceIntent(item?.intent);
    if (!checked.ok || checked.intent.id !== item?.id || checked.intent.version !== 2) {
      throw Object.assign(new Error("来源本地确认压缩输入无效"), {
        code: "FINANCING_SOURCE_ACK_RETENTION_RECORD_INVALID"
      });
    }
    const current = await readSourceAcknowledgement(item.id);
    if (current.version !== 2) return { compacted: false, id: item.id, reason: "already-compact" };
    if (JSON.stringify(current) !== JSON.stringify(checked.intent)) {
      return { compacted: false, id: item.id, reason: "changed" };
    }
    const compacted = compactManualEvidenceSourceIntent(current);
    if (!compacted.ok) throw Object.assign(new Error(compacted.error), { code: compacted.code });
    const compact = compacted.intent;
    const bytes = Buffer.from(JSON.stringify(compact));
    const temporaryDirectory = await fileSystem.mkdtemp(path.join(sourceRoot, ".ack-retention-"));
    try {
      const temporary = path.join(temporaryDirectory, `${item.id}.retained.json`);
      await fileSystem.writeFile(temporary, bytes, { flag: "wx", flush: true });
      await fileSystem.rename(temporary, path.join(sourceRoot, `${item.id}.retained.json`));
    } finally {
      await fileSystem.rm(temporaryDirectory, { recursive: true, force: true });
    }
    return { compacted: true, id: item.id, bytesBefore: item.bytes, bytesAfter: bytes.length };
  }

  async function readSourceAcknowledgement(id) {
    const bytes = await readBytes(path.join(sourceRoot, `${id}.retained.json`), 256 * 1024);
    const checked = validateManualEvidenceSourceIntent(JSON.parse(bytes.toString("utf8")));
    if (!checked.ok || checked.intent.id !== id) {
      throw Object.assign(new Error("来源本地确认记录校验失败"), {
        code: "FINANCING_SOURCE_ACK_RETENTION_RECORD_INVALID"
      });
    }
    return checked.intent;
  }

  async function listFiles(root, quarantined) {
    let entries;
    try { entries = await fileSystem.readdir(root, { withFileTypes: true }); }
    catch (error) { if (error?.code === "ENOENT") return []; throw error; }
    const files = [];
    for (const entry of entries) {
      if (!entry.isFile() || !/^[a-f0-9]{24}-[a-f0-9]{64}\.txt$/.test(entry.name)) continue;
      const stats = await fileSystem.stat(path.join(root, entry.name));
      files.push({
        ref: `financing-radar-sources/${entry.name}`,
        bytes: Number(stats.size),
        modifiedAtMs: Number(stats.mtimeMs),
        quarantined
      });
    }
    return files.sort((left, right) => left.ref.localeCompare(right.ref));
  }

  async function quarantineObject(ref, nowMs) {
    const normalized = normalizeFinancingSourceRef(ref);
    const live = path.join(dataDir, normalized);
    const quarantined = path.join(quarantineRoot, path.basename(normalized));
    await fileSystem.mkdir(quarantineRoot, { recursive: true });
    let linked = false;
    try {
      await fileSystem.link(live, quarantined);
      linked = true;
      const at = new Date(nowMs);
      await fileSystem.utimes(quarantined, at, at);
      await fileSystem.unlink(live);
      return { ok: true, ref: normalized };
    } catch (error) {
      if (linked) await fileSystem.unlink(quarantined).catch(() => {});
      if (error?.code === "ENOENT") return { ok: false, ref: normalized, reason: "missing" };
      if (error?.code === "EEXIST") return { ok: false, ref: normalized, reason: "quarantine-conflict" };
      throw error;
    }
  }

  async function deleteQuarantinedObject(ref) {
    const normalized = normalizeFinancingSourceRef(ref);
    try {
      await fileSystem.unlink(path.join(quarantineRoot, path.basename(normalized)));
      return { ok: true, ref: normalized };
    } catch (error) {
      if (error?.code === "ENOENT") return { ok: false, ref: normalized, reason: "missing" };
      throw error;
    }
  }

  return {
    listLiveObjects,
    listQuarantinedObjects,
    listProtectedReferences,
    listAcknowledgementCompactionCandidates,
    compactAcknowledgementRecord,
    quarantineObject,
    deleteQuarantinedObject
  };
}

module.exports = { createFinancingSourceRetentionFileStore };
