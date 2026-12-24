import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import runtimeConfig from "../shared/runtime-config.js";
import cliOutput from "../shared/cli-output.js";

const require = createRequire(import.meta.url);
const { createPostgresRepairBackfillDataAccess } = require("../storage/data-access/postgres-runtime-data-access.js");
const { investmentFieldTaxonomy } = require("../shared/shared-config.js");
const { mergeCompanyTaxonomyAdditions } = require("../company/company-taxonomy-addition-merge.js");
const { verifyDeploymentWriteTarget } = require("./deployment-write-guard.js");

const { loadEnvFile } = runtimeConfig;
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
if (!options.level1) throw new Error("必须通过 --level1=一级分类 指定增量合并范围");
const store = createPostgresRepairBackfillDataAccess({ appendAuditEvent: async () => {} });
if (!store.isEnabled()) throw new Error("DATABASE_URL 未配置");

try {
  await store.ensureSchema();
  const current = await store.readCompanyDirectoryTaxonomy();
  const additions = options.level2
    ? [{ level1: options.level1, level2: [options.level2] }]
    : investmentFieldTaxonomy;
  const next = mergeCompanyTaxonomyAdditions(current, additions, { level1: options.level1 });
  const before = current.find((item) => item?.level1 === options.level1) || null;
  const after = next.find((item) => item?.level1 === options.level1) || null;
  const changed = JSON.stringify(before) !== JSON.stringify(after);
  if (options.apply && changed) {
    const result = await store.commitCompanyDirectoryTaxonomy({
      taxonomy: next,
      expectedTaxonomy: current,
      auditEvent: {
        id: `audit_company_taxonomy_merge_${Date.now().toString(36)}`,
        type: "company.taxonomy.additions.merged",
        at: new Date().toISOString(),
        detail: {
          actor: "scripts/merge-company-taxonomy-additions",
          level1: options.level1,
          level2: options.level2 || "",
          before: current,
          after: next
        }
      }
    });
    if (!result?.ok) throw new Error(result?.error || "公司分类增量合并失败");
  }
  writeStdout(JSON.stringify({
    ok: true,
    apply: options.apply,
    changed,
    level1: options.level1,
    level2: options.level2 || "",
    before,
    after
  }, null, 2));
} finally {
  await store.close?.().catch(() => {});
}

function readOptions(args = []) {
  const value = (name) => args.find((item) => item.startsWith(`${name}=`))?.slice(name.length + 1) || "";
  return {
    apply: args.includes("--apply"),
    expectedCommit: String(value("--expected-commit")).trim(),
    level1: String(value("--level1")).trim(),
    level2: String(value("--level2")).trim()
  };
}
