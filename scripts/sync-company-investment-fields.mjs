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
const {
  buildCompanyInvestmentFieldSync
} = require("../company/company-investment-field-sync-service.js");
const {
  buildCorroboratedClassificationRecovery
} = require("../company/company-directory-classification-recovery-service.js");
const { investmentFieldTaxonomy } = require("../shared/shared-config.js");
const { normalizeCompanyTaxonomy } = require("../shared/company-investment-category-matcher.js");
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
const stats = {
  apply: options.apply,
  recoveryOnly: options.recoveryOnly,
  scanned: 0,
  recoveredClassifications: 0,
  synced: 0,
  unchanged: 0,
  skipped: 0,
  failed: 0,
  results: []
};

try {
  if (options.apply) await writeStore.ensureSchema();
  const { entries, taxonomy: configuredTaxonomy } = await readStore.readAuditInput();
  const taxonomy = normalizeCompanyTaxonomy(configuredTaxonomy).length
    ? normalizeCompanyTaxonomy(configuredTaxonomy)
    : normalizeCompanyTaxonomy(investmentFieldTaxonomy);
  const selected = entries
    .filter((entry) => !options.company || String(entry.title || "").includes(options.company))
    .slice(0, options.limit);

  for (const entry of selected) {
    stats.scanned += 1;
    const recovery = buildCorroboratedClassificationRecovery(entry, taxonomy);
    if (options.recoveryOnly && !recovery) {
      stats.skipped += 1;
      continue;
    }
    const sync = buildCompanyInvestmentFieldSync(recovery?.entry || entry, taxonomy);
    const nextEntry = sync?.entry || recovery?.entry || null;
    const changed = Boolean(recovery || sync?.changed);
    if (!nextEntry) {
      stats.skipped += 1;
      continue;
    }
    if (!changed) {
      stats.unchanged += 1;
      continue;
    }
    if (options.apply) {
      const result = await writeStore.applyCompanyDirectoryClassification({
        entryId: entry.id,
        expectedRevision: entry.entryRevision,
        classification: nextEntry.directoryCategoryClassification,
        investmentField: sync?.investmentField || recovery?.investmentField || "",
        actor: "company-directory-classification-recovery",
        reason: recovery
          ? "恢复可核验的公司目录分类签名"
          : "同步公司投资领域",
        source: "company_directory_classification_recovery",
        auditType: "company.directory_category_classification.recovered"
      });
      if (!result?.ok) {
        stats.failed += 1;
        addResult({ entryId: entry.id || "", title: entry.title || "", status: "failed" });
        continue;
      }
    }
    if (recovery) stats.recoveredClassifications += 1;
    stats.synced += 1;
    addResult({
      entryId: entry.id || "",
      title: entry.title || "",
      previous: String(entry.sections?.投资领域 || "").trim(),
      investmentField: sync?.investmentField || recovery?.investmentField || "",
      classificationRecovered: Boolean(recovery),
      status: options.apply ? "applied" : "dry-run"
    });
  }
  if (options.apply) {
    await writeStore.recordAuditEvent({
      id: `audit_company_directory_classification_recovery_${Date.now().toString(36)}`,
      type: "company.directory_category_classification.recovered",
      at: new Date().toISOString(),
      detail: {
        actor: "company-directory-classification-recovery",
        scanned: stats.scanned,
        recoveredClassifications: stats.recoveredClassifications,
        synced: stats.synced,
        failed: stats.failed
      }
    });
  }
  writeStdout(JSON.stringify({ ok: stats.failed === 0, ...stats }, null, 2));
  if (stats.failed) process.exitCode = 1;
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
    recoveryOnly: args.includes("--recovery-only"),
    expectedCommit: value("--expected-commit"),
    company: value("--company"),
    limit: Math.max(1, Number.parseInt(value("--limit"), 10) || Number.MAX_SAFE_INTEGER),
    sampleLimit: Math.max(0, Number.parseInt(value("--sample-limit"), 10) || 20)
  };
}

function addResult(result) {
  if (stats.results.length < options.sampleLimit) stats.results.push(result);
}
