import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import runtimeConfig from "../shared/runtime-config.js";
import cliOutput from "../shared/cli-output.js";

const require = createRequire(import.meta.url);
const { createPostgresRepairBackfillDataAccess } = require("../storage/data-access/postgres-runtime-data-access.js");
const { buildPostgresPoolOptions } = require("../storage/postgres/postgres-pool-config.js");
const {
  createPostgresCompanyTaxonomyAuditStore
} = require("../storage/postgres/taxonomy/postgres-company-taxonomy-audit-store.js");
const { createCompanyDirectoryCategoryClassifierService } = require("../company/ai/company-directory-category-classifier-service.js");
const { parseJsonObject } = require("../ai/model-json-response.js");
const { getModelConfig } = require("../shared/runtime-config.js");
const { investmentFieldTaxonomy } = require("../shared/shared-config.js");
const {
  getCompanyInvestmentCategoryPairs,
  normalizeCompanyTaxonomy
} = require("../shared/company-investment-category-matcher.js");
const { buildCompanyInvestmentFieldSync } = require("../company/company-investment-field-sync-service.js");
const {
  hasCurrentClassification,
  persistCompanyDirectoryAiClassification,
  selectCompanyDirectoryClassificationTargets
} = require("../company/company-directory-ai-classification-batch-service.js");
const { verifyDeploymentWriteTarget } = require("./deployment-write-guard.js");
const { Pool } = require("pg");

const { getRuntimeEnvValue, loadEnvFile } = runtimeConfig;
const { writeStdout } = cliOutput;
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
await loadEnvFile(path.join(repoRoot, ".env")).catch(() => {});

const options = readOptions(process.argv.slice(2));
if (options.apply) {
  const guard = verifyDeploymentWriteTarget({
    rootDir: repoRoot,
    expectedCommit: options.expectedCommit
  });
  if (!guard.ok) throw new Error(guard.error);
}
const databaseUrl = getRuntimeEnvValue("DATABASE_URL") || "";
if (!databaseUrl) throw new Error("DATABASE_URL 未配置");
const pool = new Pool(buildPostgresPoolOptions({
  connectionString: databaseUrl,
  maxEnv: "POSTGRES_WIKI_POOL_MAX",
  defaultMax: 2
}));
const readStore = createPostgresCompanyTaxonomyAuditStore({ query: pool.query.bind(pool) });
const writeStore = options.apply ? createPostgresRepairBackfillDataAccess({ appendAuditEvent: async () => {} }) : null;

const classifier = createCompanyDirectoryCategoryClassifierService({
  getModelConfig,
  appendAuditEvent: async () => {},
  signalWithTimeout,
  isAbortError: (error) => error?.name === "AbortError",
  modelRequestUrl: (config = {}) => {
    const baseUrl = String(config.baseUrl || "").replace(/\/+$/, "");
    return /\/chat\/completions(?:\?.*)?$/.test(baseUrl) ? baseUrl : `${baseUrl}/chat/completions`;
  },
  parseJsonObject
});

const stats = {
  apply: options.apply,
  scanned: 0,
  classified: 0,
  unclassified: 0,
  taxonomyGaps: 0,
  unchanged: 0,
  failed: 0,
  results: []
};
try {
  if (options.apply) await writeStore.ensureSchema();
  const { entries: storedEntries, taxonomy: configuredTaxonomy } = await readStore.readAuditInput();
  const taxonomy = normalizeCompanyTaxonomy(configuredTaxonomy).length
    ? normalizeCompanyTaxonomy(configuredTaxonomy)
    : normalizeCompanyTaxonomy(investmentFieldTaxonomy);
  const entries = selectCompanyDirectoryClassificationTargets(storedEntries, taxonomy, options);

  let nextIndex = 0;
  const classifyNextEntry = async () => {
    const index = nextIndex;
    nextIndex += 1;
    if (index >= entries.length) return;
    const entry = entries[index];
    stats.scanned += 1;
    if (!options.force && !options.missingOnly && !options.unclassifiedOnly && hasCurrentClassification(entry, taxonomy)) {
      stats.unchanged += 1;
    } else {
      try {
        const previous = getCompanyInvestmentCategoryPairs(entry, taxonomy);
        const classification = await classifier.classifyCompanyDirectory(entry, taxonomy, {
          actor: options.actor,
          candidateMode: "taxonomy"
        });
        if (!classification) {
          stats.failed += 1;
          stats.results.push({ entryId: entry.id || "", title: entry.title || "", previous, status: "failed" });
          return classifyNextEntry();
        }
        const primary = classification.categories[0];
        if (primary?.level1 === "其他" && primary?.level2 === "未明确领域") stats.unclassified += 1;
        else stats.classified += 1;
        if (classification.taxonomyGap) stats.taxonomyGaps += 1;
        const sync = buildCompanyInvestmentFieldSync({
          ...entry,
          directoryCategoryClassification: classification
        }, taxonomy);
        if (!sync) throw new Error(`分类结果无法同步到投资领域：${entry.title || entry.id}`);
        const result = {
          entryId: entry.id || "",
          title: entry.title || "",
          previous,
          categories: classification.categories,
          rejected: classification.rejected,
          taxonomyGap: classification.taxonomyGap || null,
          investmentField: sync.investmentField,
          status: options.apply ? "applied" : "dry-run"
        };
        if (options.apply) {
          const persisted = await persistCompanyDirectoryAiClassification({
            store: writeStore,
            entry,
            classification,
            taxonomy,
            actor: options.actor
          });
          if (!persisted.ok) throw new Error(persisted.error);
          result.versionRecorded = true;
          result.versionId = persisted.versionId || "";
          if (persisted.warnings?.length) {
            result.warnings = persisted.warnings;
            result.auditError = persisted.auditError || "";
          }
        }
        stats.results.push(result);
      } catch (error) {
        stats.failed += 1;
        stats.results.push({
          entryId: entry.id || "",
          title: entry.title || "",
          status: "failed",
          error: error?.message || String(error)
        });
      }
    }
    return classifyNextEntry();
  };
  await Promise.all(Array.from(
    { length: Math.min(options.concurrency, entries.length) },
    () => classifyNextEntry()
  ));

  writeStdout(JSON.stringify({ ok: true, ...stats }, null, 2));
} finally {
  await Promise.all([
    pool.end().catch(() => {}),
    writeStore?.close?.().catch(() => {})
  ]);
}

function readOptions(args = []) {
  const value = (name) => args.find((item) => item.startsWith(`${name}=`))?.slice(name.length + 1) || "";
  return {
    apply: args.includes("--apply"),
    force: args.includes("--force"),
    missingOnly: args.includes("--missing-only"),
    unclassifiedOnly: args.includes("--unclassified-only"),
    expectedCommit: value("--expected-commit").trim(),
    company: value("--company"),
    category: value("--category"),
    actor: value("--actor").trim() || "公司目录 AI 重建",
    concurrency: Math.max(1, Math.min(8, Number.parseInt(value("--concurrency"), 10) || 4)),
    limit: Math.max(1, Number.parseInt(value("--limit"), 10) || Number.MAX_SAFE_INTEGER)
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
