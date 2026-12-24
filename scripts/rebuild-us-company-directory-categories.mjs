import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { createPostgresRepairBackfillDataAccess } = require("../storage/data-access/postgres-runtime-data-access.js");
const { createCompanyDirectoryCategoryClassifierService } = require("../company/ai/company-directory-category-classifier-service.js");
const { createUsCompanyDirectoryCategoryBackfillService } = require("../us-company/directory-category-backfill-service.js");
const { parseJsonObject } = require("../ai/model-json-response.js");
const { getModelConfig, loadEnvFile } = require("../shared/runtime-config.js");
const { writeJson } = require("../shared/cli-output.js");
const { verifyDeploymentWriteTarget } = require("./deployment-write-guard.js");

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
await loadEnvFile(path.join(rootDir, ".env"));
const options = readOptions(process.argv.slice(2));
if (options.apply) {
  const guard = verifyDeploymentWriteTarget({
    rootDir,
    expectedCommit: options.expectedCommit
  });
  if (!guard.ok) throw new Error(guard.error);
}
const store = createPostgresRepairBackfillDataAccess({ appendAuditEvent: async () => {} });
if (!store.isEnabled()) throw new Error("DATABASE_URL 未配置");
const appendAuditEvent = (type, detail) => store.recordAuditEvent?.({
  id: `audit_us_company_category_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
  type,
  at: new Date().toISOString(),
  detail
});

const classifier = createCompanyDirectoryCategoryClassifierService({
  getModelConfig,
  appendAuditEvent,
  signalWithTimeout,
  isAbortError: (error) => error?.name === "AbortError",
  modelRequestUrl: (config = {}) => {
    const baseUrl = String(config.baseUrl || "").replace(/\/+$/, "");
    return /\/chat\/completions(?:\?.*)?$/.test(baseUrl) ? baseUrl : `${baseUrl}/chat/completions`;
  },
  parseJsonObject
});
const service = createUsCompanyDirectoryCategoryBackfillService({
  store,
  classifyCompanyDirectory: classifier.classifyCompanyDirectory,
  appendAuditEvent
});

try {
  await store.ensureSchema();
  const result = await service.run(options);
  writeJson(result);
  if (!result.ok || result.failed) process.exitCode = 1;
} finally {
  await store.close?.().catch(() => {});
}

function readOptions(args = []) {
  const value = (name) => args.find((item) => item.startsWith(`${name}=`))?.slice(name.length + 1) || "";
  return {
    apply: args.includes("--apply"),
    force: args.includes("--force"),
    unclassifiedOnly: args.includes("--unclassified-only"),
    expectedCommit: value("--expected-commit").trim(),
    company: value("--company"),
    limit: Number.parseInt(value("--limit"), 10) || Number.MAX_SAFE_INTEGER,
    concurrency: Number.parseInt(value("--concurrency"), 10) || 3,
    actor: "海外公司目录分类回填"
  };
}

function signalWithTimeout(parentSignal, timeoutMs) {
  const controller = new AbortController();
  const abort = () => controller.abort(parentSignal?.reason);
  if (parentSignal?.aborted) abort();
  else parentSignal?.addEventListener?.("abort", abort, { once: true });
  const timer = setTimeout(() => controller.abort(new Error("模型请求超时")), timeoutMs);
  return {
    signal: controller.signal,
    clear() {
      clearTimeout(timer);
      parentSignal?.removeEventListener?.("abort", abort);
    }
  };
}
