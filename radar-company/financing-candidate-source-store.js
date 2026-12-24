"use strict";

const { createManualEvidenceSourceIntent, validateManualEvidenceSourceIntent } = require("./manual-evidence-source-intent.js");
const { createHash } = require("node:crypto");
const fileSystem = require("node:fs/promises");
const { readBoundedFile } = require("../shared/bounded-file-reader.js");
const { throwIfAborted } = require("../storage/jobs/job-abort.js");
const {
  RADAR_SOURCE_SNAPSHOT_DEFAULT_MAX_BYTES,
  normalizeRadarSourceSnapshotMaxBytes
} = require("../shared/resource-limit-contracts.js");
const path = require("node:path");

const { candidateKey, cleanCell } = require("./auto-ingest-utils.js");
const { DISCOVERY_DEFAULTS } = require("./financing-discovery-source-utils.js");

function createFinancingCandidateSourceStore(deps = {}) {
  const sourceDir = deps.sourceDir;
  const fs = deps.fileSystem || fileSystem;
  const readBytes = deps.readBytes || readBoundedFile;
  const maxBytes = normalizeRadarSourceSnapshotMaxBytes(
    deps.maxSnapshotBytes ?? RADAR_SOURCE_SNAPSHOT_DEFAULT_MAX_BYTES
  );
  const scanCursorStore = deps.scanCursorStore || null;

  let intentDirectory;
  let scanPosition;
  let pendingScanPosition;

  async function storeRadarCandidateSourceSnapshot(candidate, sourceText, { signal, retentionIdentity, retentionProgress } = {}) {
    throwIfAborted(signal);
    const text = String(sourceText || "");
    if (!sourceDir || !text) throw new Error("来源快照缺少正文或存储目录");
    const byteSize = Buffer.byteLength(text, "utf8");
    if (byteSize > maxBytes) throw Object.assign(new Error("来源快照超过字节限额"), { code: "RADAR_SOURCE_SNAPSHOT_TOO_LARGE" });
    const bytes = Buffer.from(text, "utf8");
    const digest = createHash("sha256").update(bytes).digest("hex");
    const fileName = `${sourceFileKey(candidate)}-${digest}.txt`;
    const snapshot = { version: 1, ref: `financing-radar-sources/${fileName}`, digest, byteSize };
    const preparedIntent = retentionIdentity === undefined ? null : createManualEvidenceSourceIntent(retentionIdentity, snapshot, retentionProgress);
    if (preparedIntent && !preparedIntent.ok) throw Object.assign(new Error(preparedIntent.error), { code: preparedIntent.code });
    await fs.mkdir(sourceDir, { recursive: true });
    const temporaryDirectory = await fs.mkdtemp(path.join(sourceDir, ".pending-"));
    try {
      const temporary = path.join(temporaryDirectory, "source.txt");
      await fs.writeFile(temporary, bytes, { flag: "wx", flush: true, signal });
      throwIfAborted(signal);
      if (preparedIntent) {
        const intentName = `${preparedIntent.intent.id}.intent.json`;
        const pendingIntent = path.join(temporaryDirectory, intentName);
        await fs.writeFile(pendingIntent, JSON.stringify(preparedIntent.intent), { flag: "wx", flush: true, signal });
        try { await fs.link(pendingIntent, path.join(sourceDir, intentName)); }
        catch (error) { if (error.code !== "EEXIST") throw error; }
        const storedIntent = await readSourceRetentionIntent(preparedIntent.intent.id);
        if (storedIntent.identity.candidateKey !== retentionIdentity.candidateKey
          || ["ref", "digest", "byteSize"].some(key => storedIntent.sourceSnapshot[key] !== snapshot[key])) {
          throw new Error("来源恢复记录冲突");
        }
      }
      try { await fs.link(temporary, path.join(sourceDir, fileName)); }
      catch (error) { if (error.code !== "EEXIST") throw error; }
      // A competing writer may have published this name. Never overwrite it or accept unverified bytes.
      await readRadarCandidateSourceSnapshot(snapshot, { signal });
      if (preparedIntent) await removeAcknowledgedPendingIntent(preparedIntent.intent.id);
      return { ref: snapshot.ref, truncated: false, snapshot };
    } finally { await fs.rm(temporaryDirectory, { recursive: true, force: true }); }
  }

  async function listSourceRetentionIntents({ limit = 20, scanLimit = 200 } = {}) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100
      || !Number.isSafeInteger(scanLimit) || scanLimit < limit || scanLimit > 1000) throw new Error("来源恢复扫描参数无效");
    const ids = [];
    if (!intentDirectory) {
      try { intentDirectory = await fs.opendir(sourceDir); }
      catch (error) { if (error.code === "ENOENT") return ids; throw error; }
      scanPosition = scanCursorStore ? await scanCursorStore.read() : { offset: 0, cycles: 0 };
      for (let skipped = 0; skipped < scanPosition.offset; skipped++) {
        const entry = await intentDirectory.read();
        if (!entry) {
          await closeIntentDirectory();
          scanPosition = { offset: 0, cycles: scanPosition.cycles + 1 };
          intentDirectory = await fs.opendir(sourceDir);
          break;
        }
      }
    }
    for (let scanned = 0; scanned < scanLimit && ids.length < limit; scanned++) {
      const entry = await intentDirectory.read();
      if (!entry) {
        await closeIntentDirectory();
        scanPosition = { offset: 0, cycles: scanPosition.cycles + 1 };
        break;
      }
      scanPosition.offset++;
      if (entry.isFile() && /^[a-f0-9]{64}\.intent\.json$/.test(entry.name)) ids.push(entry.name.slice(0, 64));
    }
    pendingScanPosition = { ...scanPosition };
    return ids;
  }
  async function commitSourceRetentionScan() {
    if (!pendingScanPosition) return;
    if (scanCursorStore) await scanCursorStore.commit(pendingScanPosition);
    pendingScanPosition = null;
  }
  async function closeSourceRetentionScan() {
    pendingScanPosition = null;
    await closeIntentDirectory();
  }
  async function closeIntentDirectory() {
    const directory = intentDirectory; intentDirectory = null;
    await directory?.close();
  }
  async function acknowledgeSourceRetentionIntent(id) {
    if (typeof id !== "string" || !/^[a-f0-9]{64}$/.test(id)) throw new Error("来源恢复记录 ID 无效");
    const pending = path.join(sourceDir, `${id}.intent.json`);
    try { await fs.link(pending, path.join(sourceDir, `${id}.retained.json`)); }
    catch (error) { if (!["EEXIST", "ENOENT"].includes(error.code)) throw error; }
    // Keep a local acknowledgement so concurrent publishers can still verify their record.
    await readSourceIntentFile(id, "retained");
    try { await fs.unlink(pending); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
  }

  async function removeAcknowledgedPendingIntent(id) {
    try { await readSourceIntentFile(id, "retained"); }
    catch (error) { if (error.code === "ENOENT") return; throw error; }
    // Publish pending first, then check the immutable acknowledgement: either writer
    // or acknowledger removes the duplicate, regardless of which link won the race.
    try { await fs.unlink(path.join(sourceDir, `${id}.intent.json`)); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
  }

  async function readSourceRetentionIntent(id) {
    try { return await readSourceIntentFile(id, "intent"); }
    catch (error) {
      if (error.code !== "ENOENT") throw error;
      return readSourceIntentFile(id, "retained");
    }
  }
  async function readSourceIntentFile(id, kind) {
    if (typeof id !== "string" || !/^[a-f0-9]{64}$/.test(id)) throw new Error("来源恢复记录 ID 无效");
    const bytes = await readBytes(path.join(sourceDir, `${id}.${kind}.json`), 256 * 1024);
    if (bytes.length > 256 * 1024) throw new Error("来源恢复记录超过限额");
    const checked = validateManualEvidenceSourceIntent(JSON.parse(bytes.toString("utf8")));
    if (!checked.ok || checked.intent.id !== id) throw new Error("来源恢复记录校验失败");
    return checked.intent;
  }

  async function readRadarCandidateSourceSnapshot(snapshot, { signal } = {}) {
    throwIfAborted(signal);
    if (snapshot?.version !== 1 || !/^[a-f0-9]{64}$/.test(snapshot.digest || "")
      || !Number.isSafeInteger(snapshot.byteSize) || snapshot.byteSize < 1 || snapshot.byteSize > maxBytes
      || !new RegExp(`^financing-radar-sources/[a-f0-9]{24}-${snapshot.digest}\\.txt$`).test(snapshot.ref || "")) {
      throw new Error("来源快照引用无效");
    }
    const fileName = path.basename(snapshot.ref);
    let bytes;
    try {
      bytes = await readBytes(path.join(sourceDir, fileName), maxBytes, { signal });
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
      bytes = await readBytes(path.join(sourceDir, ".retention-quarantine", fileName), maxBytes, { signal });
    }
    if (bytes.length !== snapshot.byteSize || createHash("sha256").update(bytes).digest("hex") !== snapshot.digest) {
      throw new Error("来源快照内容校验失败");
    }
    return bytes.toString("utf8");
  }

  async function storeRadarCandidateSourceText(candidate = {}, sourceText = "", config = {}) {
    const text = cleanCell(sourceText);
    const previewChars = Math.max(100, Number(config.candidateSourcePreviewChars || DISCOVERY_DEFAULTS.candidateSourcePreviewChars));
    const maxReadChars = Math.max(previewChars, Number(config.candidateSourceTextChars || DISCOVERY_DEFAULTS.candidateSourceTextChars));
    const preview = text.slice(0, previewChars);
    if (!text || text.length <= previewChars) {
      return { preview, ref: "", truncated: false };
    }
    if (!sourceDir) return { preview, ref: "", truncated: true };
    const stored = await storeRadarCandidateSourceSnapshot(candidate, text.slice(0, maxReadChars));
    return { ...stored, preview, truncated: text.length > maxReadChars };
  }

  return {
    listSourceRetentionIntents,
    commitSourceRetentionScan,
    closeSourceRetentionScan,
    acknowledgeSourceRetentionIntent,
    readSourceRetentionIntent,
    storeRadarCandidateSourceText,
    storeRadarCandidateSourceSnapshot,
    readRadarCandidateSourceSnapshot
  };
}

function sourceFileKey(candidate = {}) {
  return createHash("sha256")
    .update([candidateKey(candidate), candidate.sourceUrl || "", candidate.companyName || ""].join("|"))
    .digest("hex")
    .slice(0, 24);
}

module.exports = {
  createFinancingCandidateSourceStore,
  sourceFileKey
};
