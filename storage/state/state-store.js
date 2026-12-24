const { getRuntimeEnvValue } = require("../../shared/runtime-config.js");
const { appendFile, copyFile, mkdir, readFile, readdir, rename, rm, stat, writeFile } = require("node:fs/promises");
const path = require("node:path");
const { normalizeSourceIds } = require("../../repositories/wiki-repository.js");
const { buildSourceFingerprint } = require("../../ingest-pipeline/source-draft-builder.js");
const { normalizeTimestamp, resolveEntryIngestedAt } = require("../../shared/date-utils.js");
const { defaultAutoApplyKinds } = require("../../shared/wiki-lint-auto-apply-kinds.js");
const { isRegisteredCandidateKind } = require("../../shared/wiki-lint-candidate-registry.js");
const { createStateAccessObserver, measureStateAccess } = require("./state-access-observer.js");
const { externalizeStateContent } = require("./state-store-externalizer.js");

const STATE_SCHEMA_VERSION = "editable-company-taxonomy-v1";

function createEmptyState() {
  return {
    schemaVersion: STATE_SCHEMA_VERSION,
    entries: [],
    drafts: [],
    sources: [],
    pipeline: [],
    jobs: [],
    companyTaxonomy: [],
    lintConfig: createDefaultLintConfig(),
    lintHealth: createDefaultLintHealth(),
    lintFindings: [],
    lintExecutions: [],
    lintRuns: [],
    users: []
  };
}

function createStateStore({
  dataDir,
  stateFile,
  auditFile,
  id,
  afterWrite = null,
  afterAudit = null,
  prepareStateWrite = async (state) => state,
  sourceContentStore = null,
  entryContentStore = null,
  sourceContentInlineMaxChars = 2000,
  stateAccessObserver = createStateAccessObserver()
}) {
  async function ensureDataDir() {
    await mkdir(dataDir, { recursive: true });
    await cleanupStaleTempStateFiles().catch(() => {});
    const existing = await readJson(stateFile, null);
    if (!isCompatibleState(existing)) {
      const recovered = await recoverLatestCompatibleStateBackup();
      if (recovered) {
        await persistState(recovered, { skipAfterWrite: true });
        await appendAuditEvent("state.recovered", {
          actor: "state-store",
          reason: "启动时检测到 state.json 缺失或不兼容，已从最近兼容备份恢复。",
          entries: recovered.entries?.length || 0,
          sources: recovered.sources?.length || 0
        });
        return;
      }
      await backupInvalidStateFile();
      await persistState(createEmptyState(), { skipAfterWrite: true });
      await appendAuditEvent("state.initialized_empty", {
        actor: "state-store",
        reason: "启动时未找到兼容 state.json，也没有可恢复备份。"
      });
    }
  }

  async function readJson(filePath, fallback) {
    try {
      const content = await readFile(filePath, "utf-8");
      if (!content.trim()) return fallback;
      return JSON.parse(content);
    } catch {
      return fallback;
    }
  }

  async function writeJson(filePath, value) {
    const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    try {
      await writeFile(tmpPath, JSON.stringify(value, null, 2));
      await rename(tmpPath, filePath);
      return value;
    } catch (error) {
      await rm(tmpPath, { force: true }).catch(() => {});
      throw error;
    }
  }

  async function cleanupStaleTempStateFiles() {
    const maxAgeMs = readPositiveInt(getRuntimeEnvValue("STATE_TMP_CLEANUP_MAX_AGE_MS"), 30 * 60 * 1000);
    const maxDeletes = readPositiveInt(getRuntimeEnvValue("STATE_TMP_CLEANUP_MAX_DELETES"), 100);
    const files = await readdir(dataDir).catch(() => []);
    const prefix = `${path.basename(stateFile)}.tmp-`;
    const staleFiles = [];
    const now = Date.now();
    for (const file of files) {
      if (!file.startsWith(prefix)) continue;
      const filePath = path.join(dataDir, file);
      const info = await stat(filePath).catch(() => null);
      if (!info || now - info.mtimeMs < maxAgeMs) continue;
      staleFiles.push({ filePath, mtimeMs: info.mtimeMs });
    }
    staleFiles.sort((left, right) => left.mtimeMs - right.mtimeMs);
    for (const item of staleFiles.slice(0, maxDeletes)) {
      await rm(item.filePath, { force: true }).catch(() => {});
    }
  }

  async function backupInvalidStateFile() {
    try {
      await copyFile(stateFile, `${stateFile}.invalid-${timestampForFilename()}`);
    } catch {}
  }

  async function recoverLatestCompatibleStateBackup() {
    let files = [];
    try {
      files = await readdir(dataDir);
    } catch {
      return null;
    }
    const candidates = [];
    for (const file of files) {
      if (!file.startsWith(`${path.basename(stateFile)}.bak`) && !file.startsWith(`${path.basename(stateFile)}.empty-before-restore`)) continue;
      const filePath = path.join(dataDir, file);
      const value = await readJson(filePath, null);
      if (!isCompatibleState(value) || !(value.entries || []).length) continue;
      try {
        const info = await stat(filePath);
        candidates.push({ value, mtimeMs: info.mtimeMs });
      } catch {}
    }
    candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
    return candidates[0]?.value || null;
  }

  // Legacy full-state access: keep for file fallback, snapshots, and migration.
  // New business writes should use repository-level operations instead of
  // readState -> mutate arrays -> writeState.
  async function readState(fallback = createEmptyState()) {
    const startedAt = Date.now();
    const state = await readJson(stateFile, fallback);
    const normalized = isCompatibleState(state) ? normalizeStateForWrite(state) : fallback;
    measureStateAccess({
      observer: stateAccessObserver,
      operation: "readState",
      backend: "file",
      start: startedAt,
      state: normalized,
      stateFile,
      reason: normalized === fallback && state !== fallback ? "incompatible-state" : ""
    });
    return normalized;
  }

  async function externalizeState(state) {
    const normalized = normalizeStateForWrite(state);
    return externalizeStateContent({
      state: normalized,
      sourceContentStore,
      entryContentStore,
      sourceContentInlineMaxChars
    });
  }

  // Legacy full-state write: acceptable for snapshots and fallback only.
  // Prefer repository-level writes for production workflows.
  async function writeState(state, options = {}) {
    const writeOptions = { ...options };
    const prepared = await prepareStateWrite(state, {
      readCurrentState: readCurrentStateForWrite, skipAfterWrite: writeOptions.skipAfterWrite === true
    });
    return persistState(prepared, writeOptions);
  }

  async function readCurrentStateForWrite() {
    try {
      return JSON.parse(await readFile(stateFile, "utf-8"));
    } catch (error) {
      if (error.code === "ENOENT") return null;
      throw error;
    }
  }

  // Startup recovery is a trusted restoration of the file, not a business
  // mutation. Public writes (including resetAll) always run the injected guard.
  async function persistState(state, options = {}) {
    const startedAt = Date.now();
    const normalized = await externalizeState(state);
    await writeJson(stateFile, normalized);
    if (afterWrite && options.skipAfterWrite !== true) await afterWrite(normalized).catch(() => {});
    measureStateAccess({
      observer: stateAccessObserver,
      operation: "writeState",
      backend: "file",
      start: startedAt,
      state: normalized,
      stateFile,
      reason: options.skipAfterWrite === true ? "skip-after-write" : ""
    });
    return normalized;
  }

  async function appendAuditEvent(type, detail) {
    const event = {
      id: id("audit"),
      type,
      at: new Date().toISOString(),
      detail
    };
    await appendFile(auditFile, `${JSON.stringify(event)}\n`);
    if (afterAudit) await afterAudit(event).catch(() => {});
    return event;
  }

  async function readAuditEvents(limit) {
    try {
      const content = await readFile(auditFile, "utf-8");
      const events = content
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line))
        .reverse();
      const requestedLimit = Number(limit);
      if (!Number.isFinite(requestedLimit) || requestedLimit <= 0) return events;
      return events.slice(0, Math.max(1, Math.min(requestedLimit, 5000)));
    } catch {
      return [];
    }
  }

  async function resetAll() {
    const state = createEmptyState();
    await writeState(state);
    await writeFile(auditFile, "");
    return state;
  }

  return {
    ensureDataDir,
    readJson,
    externalizeState,
    readState,
    writeState,
    appendAuditEvent,
    readAuditEvents,
    resetAll
  };
}

function readPositiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function timestampForFilename() {
  return new Date().toISOString().replace(/[-:]/g, "").replace(/\..+$/, "").replace("T", "-");
}

function isCompatibleState(state) {
  return Boolean(state && state.schemaVersion === STATE_SCHEMA_VERSION && Array.isArray(state.entries) && Array.isArray(state.sources));
}

function normalizeStateForWrite(state) {
  const value = state && typeof state === "object" ? state : createEmptyState();
  const entries = Array.isArray(value.entries) ? value.entries.map(normalizeEntrySourceRelation) : [];
  const drafts = Array.isArray(value.drafts) ? value.drafts.map(normalizeDraftSourceRelation) : [];
  return {
    ...value,
    schemaVersion: STATE_SCHEMA_VERSION,
    entries,
    drafts,
    sources: Array.isArray(value.sources) ? value.sources.map(normalizeSourceRecord) : [],
    pipeline: Array.isArray(value.pipeline) ? value.pipeline.map((item) => normalizeTimestampFields(item, ["createdAt", "updatedAt", "at"])) : [],
    jobs: Array.isArray(value.jobs) ? value.jobs.map(normalizeJobRecord) : [],
    companyTaxonomy: Array.isArray(value.companyTaxonomy) ? value.companyTaxonomy : [],
    lintConfig: normalizeLintConfig(value.lintConfig),
    lintHealth: normalizeLintHealth(value.lintHealth),
    lintFindings: Array.isArray(value.lintFindings) ? value.lintFindings : [],
    lintExecutions: Array.isArray(value.lintExecutions) ? value.lintExecutions : [],
    lintRuns: Array.isArray(value.lintRuns) ? value.lintRuns : [],
    users: Array.isArray(value.users) ? value.users : []
  };
}

function normalizeJobRecord(job) {
  const value = job && typeof job === "object" ? { ...job } : {};
  return normalizeTimestampFields(value, ["createdAt", "updatedAt", "startedAt", "completedAt", "heartbeatAt", "lockedUntil"]);
}

function normalizeSourceRecord(source) {
  const value = source && typeof source === "object" ? { ...source } : {};
  if (!value.sourceFingerprint) value.sourceFingerprint = buildSourceFingerprint(value);
  return normalizeTimestampFields(value, ["createdAt", "updatedAt", "syncedAt", "ignoredAt"]);
}

function normalizeEntrySourceRelation(entry) {
  const value = entry && typeof entry === "object" ? { ...entry } : {};
  value.sourceIds = normalizeSourceIds(value.sourceIds || []);
  const ingestedAt = normalizeTimestamp(resolveEntryIngestedAt(value)) || normalizeTimestamp(value.updatedAt);
  if (ingestedAt) {
    value.createdAt = normalizeTimestamp(value.createdAt) || ingestedAt;
    value.ingestedAt = normalizeTimestamp(value.ingestedAt) || value.createdAt;
  }
  value.updatedAt = normalizeTimestamp(value.updatedAt) || value.updatedAt || value.ingestedAt || "";
  if (Array.isArray(value.versions)) {
    value.versions = value.versions.map((version) => ({
      ...version,
      at: normalizeTimestamp(version?.at) || version?.at || ""
    }));
  }
  return value;
}

function normalizeDraftSourceRelation(draft) {
  const value = draft && typeof draft === "object" ? { ...draft } : {};
  value.sourceIds = normalizeSourceIds(value.sourceIds || []);
  return normalizeTimestampFields(value, ["createdAt", "updatedAt"]);
}

function normalizeTimestampFields(record, fields) {
  const value = record && typeof record === "object" ? { ...record } : {};
  for (const field of fields || []) {
    if (value[field]) value[field] = normalizeTimestamp(value[field]) || value[field];
  }
  return value;
}

function createDefaultLintConfig() {
  return {
    mode: "trust-ai",
    autoApplyKinds: defaultAutoApplyKinds()
  };
}

function createDefaultLintHealth() {
  return {
    score: 100,
    open: 0,
    error: 0,
    warn: 0,
    info: 0,
    updatedAt: ""
  };
}

function normalizeLintConfig(value) {
  const defaults = createDefaultLintConfig();
  const mode = value?.mode === "review-first" ? "review-first" : "trust-ai";
  const configuredAutoApplyKinds = Array.isArray(value?.autoApplyKinds)
    ? Array.from(new Set(value.autoApplyKinds
      .map((item) => String(item || "").trim())
      .filter((kind) => kind && isRegisteredCandidateKind(kind))))
    : [];
  const autoApplyKinds = configuredAutoApplyKinds.length
    ? configuredAutoApplyKinds
    : defaults.autoApplyKinds;
  return { ...defaults, ...value, mode, autoApplyKinds };
}

function normalizeLintHealth(value) {
  return { ...createDefaultLintHealth(), ...(value && typeof value === "object" ? value : {}) };
}

module.exports = {
  createEmptyState,
  createStateStore,
  normalizeStateForWrite,
  STATE_SCHEMA_VERSION,
  createDefaultLintConfig,
  createDefaultLintHealth
};
