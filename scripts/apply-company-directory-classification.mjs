import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import runtimeConfig from "../shared/runtime-config.js";
import cliOutput from "../shared/cli-output.js";

const require = createRequire(import.meta.url);
const { Pool } = require("pg");
const { createPostgresRepairBackfillDataAccess } = require("../storage/data-access/postgres-runtime-data-access.js");
const { buildPostgresPoolOptions } = require("../storage/postgres/postgres-pool-config.js");
const {
  createPostgresCompanyTaxonomyAuditStore
} = require("../storage/postgres/taxonomy/postgres-company-taxonomy-audit-store.js");
const {
  createCompanyDirectoryManualClassificationService
} = require("../company/company-directory-manual-classification-service.js");
const { investmentFieldTaxonomy } = require("../shared/shared-config.js");
const { normalizeCompanyTaxonomy } = require("../shared/company-investment-category-matcher.js");

const { getRuntimeEnvValue, loadEnvFile } = runtimeConfig;
const { writeStdout } = cliOutput;
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
await loadEnvFile(path.join(repoRoot, ".env")).catch(() => {});

const options = readOptions(process.argv.slice(2));
validateOptions(options);
const databaseUrl = getRuntimeEnvValue("DATABASE_URL") || "";
if (!databaseUrl) throw new Error("DATABASE_URL 未配置");
const pool = new Pool(buildPostgresPoolOptions({
  connectionString: databaseUrl,
  maxEnv: "POSTGRES_WIKI_POOL_MAX",
  defaultMax: 1
}));
const readStore = createPostgresCompanyTaxonomyAuditStore({ query: pool.query.bind(pool) });
const writeStore = options.apply ? createPostgresRepairBackfillDataAccess({ appendAuditEvent: async () => {} }) : null;

try {
  if (writeStore) await writeStore.ensureSchema();
  const { entries, taxonomy: configuredTaxonomy } = await readStore.readAuditInput();
  const taxonomy = normalizeCompanyTaxonomy(configuredTaxonomy).length
    ? normalizeCompanyTaxonomy(configuredTaxonomy)
    : normalizeCompanyTaxonomy(investmentFieldTaxonomy);
  const matches = entries.filter((entry) => entry.type === "公司" && String(entry.title || "").trim() === options.company);
  if (matches.length !== 1) throw new Error(`公司精确匹配数量必须为 1，实际为 ${matches.length}：${options.company}`);
  const service = createCompanyDirectoryManualClassificationService();
  const result = service.build(matches[0], taxonomy, options);
  if (!result.ok) throw new Error(result.error);

  if (writeStore) {
    const writeResult = await writeStore.applyCompanyDirectoryClassification({
      entryId: matches[0].id,
      expectedRevision: matches[0].entryRevision,
      classification: result.entry.directoryCategoryClassification,
      investmentField: result.investmentField,
      actor: options.actor,
      reason: options.reason,
      source: "company_directory_classification_manual",
      auditType: "company.directory_category_classification.manual_applied"
    });
    if (!writeResult?.ok) throw new Error(writeResult?.error || `写入 ${options.company} 失败`);
  }

  writeStdout(JSON.stringify({
    ok: true,
    apply: options.apply,
    companyId: matches[0].id || "",
    company: options.company,
    previousInvestmentField: String(matches[0].sections?.投资领域 || "").trim(),
    investmentField: result.investmentField,
    changed: result.changed,
    status: options.apply ? "applied" : "dry-run"
  }, null, 2));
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
    company: value("--company").trim(),
    level1: value("--level1").trim(),
    level2: value("--level2").trim(),
    reason: value("--reason").trim() || "人工核验主营业务",
    actor: value("--actor").trim() || "公司目录分类修正"
  };
}

function validateOptions(options) {
  if (!options.company || !options.level1 || !options.level2) {
    throw new Error("必须提供 --company、--level1 和 --level2");
  }
}
