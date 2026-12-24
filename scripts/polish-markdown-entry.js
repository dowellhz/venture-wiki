const { writeStdout, writeStderr } = require("../shared/cli-output.js");
const fs = require("node:fs");
const path = require("node:path");
const { loadEnvFile, getModelConfig, getRuntimeEnvValue } = require("../shared/runtime-config");
const { createModelAnalysisService } = require("../ai/model-analysis-service");
const { nowIso } = require("../shared/date-utils");

const root = path.resolve(__dirname, "..");
const statePath = path.join(root, "data/state.json");
const target = process.argv[2] || "";
const inputFile = process.argv[3] || "";

function readState() {
  return JSON.parse(fs.readFileSync(statePath, "utf8"));
}

function writeState(state) {
  fs.writeFileSync(statePath, JSON.stringify(state, null, 2));
}

function signalWithTimeout(parentSignal, timeoutMs) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  const abort = () => controller.abort();
  if (parentSignal?.aborted) controller.abort();
  else parentSignal?.addEventListener("abort", abort, { once: true });
  return {
    signal: controller.signal,
    clear() {
      clearTimeout(timeout);
      parentSignal?.removeEventListener("abort", abort);
    }
  };
}

function isAbortError(error) {
  return error?.name === "AbortError" || /aborted|abort/i.test(String(error?.message || error || ""));
}

function findEntry(state) {
  if (!target) throw new Error("Usage: node scripts/polish-markdown-entry.js <entry-id-or-title>");
  return state.entries.find((entry) => entry.id === target) ||
    state.entries.find((entry) => entry.title === target);
}

async function appendAuditEvent(type, detail) {
  const state = readState();
  state.auditLog = Array.isArray(state.auditLog) ? state.auditLog : [];
  state.auditLog.unshift({
    id: `audit_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    type,
    at: new Date().toISOString(),
    ...detail
  });
  writeState(state);
}

async function main() {
  await loadEnvFile(path.join(root, ".env"));
  const state = readState();
  const entry = findEntry(state);
  if (!entry) throw new Error(`Entry not found: ${target}`);
  const original = inputFile
    ? fs.readFileSync(path.resolve(root, inputFile), "utf8").trim()
    : String(entry.companyIntro || "").trim();
  if (!original) throw new Error(`Entry has empty body: ${entry.title}`);

  const service = createModelAnalysisService({
    readRuntimeEnv: getRuntimeEnvValue,
    getModelConfig: () => getModelConfig(null, "main"),
    appendAuditEvent,
    buildSystemPrompt: () => "",
    buildModelInput: async () => "",
    analyzeLocally: () => ({}),
    normalizeResult: (value) => value,
    normalizeType: (value) => value,
    isAbortError,
    signalWithTimeout
  });

  const polished = await service.polishMarkdownEntry({
    type: entry.type,
    title: entry.title,
    markdown: original,
    material: { title: entry.title }
  });

  const minLength = original.length >= 2000 ? Math.floor(original.length * 0.7) : 0;
  if (minLength && polished.length < minLength) {
    throw new Error(`AI 排版结果过短，已拒绝写入：${polished.length}/${original.length}`);
  }

  const latest = readState();
  const latestEntry = latest.entries.find((item) => item.id === entry.id);
  if (!latestEntry) throw new Error(`Entry disappeared: ${entry.id}`);
  latestEntry.companyIntro = polished;
  latestEntry.sections = {};
  latestEntry.updatedAt = nowIso();
  latestEntry.versions = Array.isArray(latestEntry.versions) ? latestEntry.versions : [];
  latestEntry.versions.unshift({
    at: latestEntry.updatedAt,
    by: "AI",
    reason: "行业研究报告正文 AI 排版，保留全文"
  });
  writeState(latest);
  writeStdout(JSON.stringify({
    id: latestEntry.id,
    title: latestEntry.title,
    type: latestEntry.type,
    before: original.length,
    after: polished.length,
    head: polished.slice(0, 200)
  }, null, 2));
}

main().catch((error) => {
  writeStderr(error.message || error);
  process.exit(1);
});
