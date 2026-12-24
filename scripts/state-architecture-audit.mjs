import runtimeConfig from "../shared/runtime-config.js";
import cliOutput from "../shared/cli-output.js";
const { writeStdout } = cliOutput;

const { getRuntimeEnvValue } = runtimeConfig;
import fs from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const require = createRequire(import.meta.url);
const { createPostgresAuditRuntimeStorage } = require("../storage/data-access/postgres-runtime-data-access.js");
const {
  evaluateStateStorageRisk,
  planObjectRetention
} = require("../ops/state-storage-risk-service.js");

const dataDir = getRuntimeEnvValue("WIKI_DATA_DIR") || path.join(rootDir, "data");
const stateFile = getRuntimeEnvValue("WIKI_STATE_FILE") || path.join(dataDir, "state.json");

const filesystem = await inspectFilesystem();
const state = await inspectStateFile();
const objectRetention = await inspectObjectRetention();
const report = {
  generatedAt: new Date().toISOString(),
  dataDir,
  stateFile,
  filesystem,
  state,
  postgres: await inspectPostgres(),
  storageRisk: evaluateStateStorageRisk({ filesystem, state, thresholds: readStorageThresholds() }),
  objectRetention
};

writeStdout(JSON.stringify(report, null, 2));

async function inspectFilesystem() {
  return {
    dataBytes: await directoryBytes(dataDir),
    objectsBytes: await directoryBytes(path.join(dataDir, "objects")),
    materialsBytes: await directoryBytes(path.join(dataDir, "materials")),
    uploadsBytes: await directoryBytes(path.join(dataDir, "uploads")),
    auditLogBytes: await fileBytes(path.join(dataDir, "audit-log.jsonl")),
    observabilityBytes: await fileBytes(path.join(dataDir, "observability.jsonl"))
  };
}

async function inspectStateFile() {
  const exists = fs.existsSync(stateFile);
  if (!exists) return { exists: false };
  const raw = await readFile(stateFile, "utf8");
  let state = null;
  try {
    state = JSON.parse(raw);
  } catch (error) {
    return {
      exists: true,
      fileBytes: Buffer.byteLength(raw),
      parseError: error.message
    };
  }
  return {
    exists: true,
    fileBytes: Buffer.byteLength(raw),
    schemaVersion: state.schemaVersion || "",
    counts: collectionCounts(state),
    collectionBytes: {
      entries: jsonBytes(state.entries),
      drafts: jsonBytes(state.drafts),
      sources: jsonBytes(state.sources),
      pipeline: jsonBytes(state.pipeline),
      jobs: jsonBytes(state.jobs),
      lintFindings: jsonBytes(state.lintFindings),
      lintExecutions: jsonBytes(state.lintExecutions),
      lintRuns: jsonBytes(state.lintRuns),
      financingRadar: jsonBytes(state.financingRadar)
    },
    largest: {
      entries: largestRecords(state.entries, summarizeEntryLike),
      drafts: largestRecords(state.drafts, summarizeEntryLike),
      sources: largestRecords(state.sources, summarizeSource),
      pipeline: largestRecords(state.pipeline, summarizePipelineItem),
      jobs: largestRecords(state.jobs, summarizeJob)
    }
  };
}

async function inspectObjectRetention() {
  let state = {};
  try {
    state = JSON.parse(await readFile(stateFile, "utf8"));
  } catch (error) {
    return {
      mode: "unavailable",
      referenceScope: "state_snapshot",
      deletionAuthorized: false,
      error: `无法建立可靠的对象引用快照：${error.message}`
    };
  }
  const files = await listFiles(path.join(dataDir, "objects"), dataDir);
  return planObjectRetention({
    state,
    files,
    minAgeMs: positiveNumber(getRuntimeEnvValue("WIKI_OBJECT_RETENTION_MIN_AGE_MS"), 7 * 24 * 60 * 60 * 1000)
  });
}

function readStorageThresholds() {
  return {
    dataBytes: positiveNumber(getRuntimeEnvValue("WIKI_STORAGE_WARN_DATA_BYTES"), undefined),
    stateFileBytes: positiveNumber(getRuntimeEnvValue("WIKI_STORAGE_WARN_STATE_BYTES"), undefined),
    objectsBytes: positiveNumber(getRuntimeEnvValue("WIKI_STORAGE_WARN_OBJECTS_BYTES"), undefined)
  };
}

async function inspectPostgres() {
  const { dataAccess: store } = createPostgresAuditRuntimeStorage({
    appendAuditEvent: async () => {}
  });
  if (!store.isEnabled()) return { enabled: false };
  try {
    await store.ensureSchema();
    const tableStats = {};
    for (const item of [
      ["wiki_entries", "data"],
      ["wiki_drafts", "data"],
      ["wiki_sources_core", "data"],
      ["wiki_pipeline_items", "data"],
      ["wiki_jobs", "data"],
      ["wiki_app_state", "value"]
    ]) {
      tableStats[item[0]] = await inspectJsonbTable(store, item[0], item[1]);
    }
    return { enabled: true, tables: tableStats };
  } catch (error) {
    return { enabled: true, error: error.message };
  }
}

async function inspectJsonbTable(store, table, jsonColumn) {
  const result = await store.query(`
    SELECT
      COUNT(*)::int AS rows,
      COALESCE(SUM(pg_column_size(${jsonColumn})), 0)::bigint AS jsonb_bytes,
      COALESCE(MAX(pg_column_size(${jsonColumn})), 0)::int AS max_jsonb_bytes
    FROM ${table}
  `);
  const largest = await store.query(`
    SELECT ${table === "wiki_app_state" ? "key AS id" : "id"}, pg_column_size(${jsonColumn})::int AS bytes
    FROM ${table}
    ORDER BY pg_column_size(${jsonColumn}) DESC
    LIMIT 10
  `);
  return {
    rows: Number(result?.rows?.[0]?.rows || 0),
    jsonbBytes: Number(result?.rows?.[0]?.jsonb_bytes || 0),
    maxJsonbBytes: Number(result?.rows?.[0]?.max_jsonb_bytes || 0),
    largestRows: (largest?.rows || []).map((row) => ({
      id: row.id || "",
      bytes: Number(row.bytes || 0)
    }))
  };
}

function collectionCounts(state = {}) {
  return {
    entries: Array.isArray(state.entries) ? state.entries.length : 0,
    drafts: Array.isArray(state.drafts) ? state.drafts.length : 0,
    sources: Array.isArray(state.sources) ? state.sources.length : 0,
    pipeline: Array.isArray(state.pipeline) ? state.pipeline.length : 0,
    jobs: Array.isArray(state.jobs) ? state.jobs.length : 0,
    users: Array.isArray(state.users) ? state.users.length : 0
  };
}

function largestRecords(collection, summarize) {
  return (Array.isArray(collection) ? collection : [])
    .map((item) => ({
      ...summarize(item),
      bytes: jsonBytes(item)
    }))
    .sort((left, right) => right.bytes - left.bytes)
    .slice(0, 10);
}

function summarizeEntryLike(item = {}) {
  return {
    id: item.id || "",
    title: item.title || "",
    type: item.type || "",
    status: item.status || item.reviewStatus || "",
    sourceCount: Array.isArray(item.sourceIds) ? item.sourceIds.length : 0,
    hasCompanyIntro: Boolean(item.companyIntro),
    hasCompanyIntroRef: Boolean(item.companyIntroRef)
  };
}

function summarizeSource(item = {}) {
  return {
    id: item.id || "",
    title: item.title || "",
    type: item.type || item.sourceType || "",
    channel: item.channel || "",
    publicPageCount: Array.isArray(item.publicPages) ? item.publicPages.length : 0,
    hasParsedText: Boolean(item.parsedText),
    hasParsedTextRef: Boolean(item.parsedTextRef),
    hasExtractedMarkdown: Boolean(item.extractedMarkdown),
    hasExtractedMarkdownRef: Boolean(item.extractedMarkdownRef)
  };
}

function summarizePipelineItem(item = {}) {
  return {
    id: item.id || "",
    title: item.title || "",
    status: item.status || ""
  };
}

function summarizeJob(item = {}) {
  return {
    id: item.id || "",
    type: item.type || item.jobType || "",
    status: item.status || "",
    hasResult: Boolean(item.result),
    hasResultRef: Boolean(item.resultRef),
    progressEvents: Array.isArray(item.progressEvents) ? item.progressEvents.length : 0
  };
}

function jsonBytes(value) {
  try {
    return Buffer.byteLength(JSON.stringify(value ?? null));
  } catch {
    return 0;
  }
}

async function fileBytes(filePath) {
  try {
    return (await stat(filePath)).size;
  } catch {
    return 0;
  }
}

async function directoryBytes(dir) {
  let total = 0;
  async function walk(current) {
    let entries = [];
    try {
      entries = await readdir(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath);
      } else if (entry.isFile()) {
        total += await fileBytes(fullPath);
      }
    }
  }
  await walk(dir);
  return total;
}

async function listFiles(dir, relativeRoot) {
  const files = [];
  async function walk(current) {
    let entries = [];
    try {
      entries = await readdir(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) await walk(fullPath);
      else if (entry.isFile()) {
        const fileStat = await stat(fullPath);
        files.push({
          path: path.relative(relativeRoot, fullPath).split(path.sep).join("/"),
          bytes: fileStat.size,
          modifiedAtMs: fileStat.mtimeMs
        });
      }
    }
  }
  await walk(dir);
  return files;
}

function positiveNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}
