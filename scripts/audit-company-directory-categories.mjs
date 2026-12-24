import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import runtimeConfig from "../shared/runtime-config.js";
import cliOutput from "../shared/cli-output.js";

const require = createRequire(import.meta.url);
const { createCompanyTaxonomyAuditService } = require("../company/company-taxonomy-audit-service.js");
const { investmentFieldTaxonomy } = require("../shared/shared-config.js");
const { buildPostgresPoolOptions } = require("../storage/postgres/postgres-pool-config.js");
const {
  createPostgresCompanyTaxonomyAuditStore
} = require("../storage/postgres/taxonomy/postgres-company-taxonomy-audit-store.js");
const { Pool } = require("pg");

const { getRuntimeEnvValue, loadEnvFile } = runtimeConfig;
const { writeStdout } = cliOutput;
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
await loadEnvFile(path.join(repoRoot, ".env")).catch(() => {});

const options = readOptions(process.argv.slice(2));
const databaseUrl = getRuntimeEnvValue("DATABASE_URL") || "";
if (!databaseUrl) throw new Error("DATABASE_URL 未配置");
const pool = new Pool(buildPostgresPoolOptions({
  connectionString: databaseUrl,
  maxEnv: "POSTGRES_WIKI_POOL_MAX",
  defaultMax: 2
}));
const store = createPostgresCompanyTaxonomyAuditStore({ query: pool.query.bind(pool) });

try {
  const { entries, taxonomy: configuredTaxonomy } = await store.readAuditInput();
  const result = createCompanyTaxonomyAuditService().audit(
    entries,
    configuredTaxonomy?.length ? configuredTaxonomy : investmentFieldTaxonomy,
    options
  );
  writeStdout(JSON.stringify(result, null, 2));
  if (options.failOnFallback && result.issueCounts.missing_authoritative_classification) process.exitCode = 1;
} finally {
  await pool.end().catch(() => {});
}

function readOptions(args = []) {
  const value = (name) => args.find((item) => item.startsWith(`${name}=`))?.slice(name.length + 1) || "";
  return {
    sampleLimit: Math.max(0, Number.parseInt(value("--sample-limit"), 10) || 100),
    failOnFallback: args.includes("--fail-on-fallback")
  };
}
