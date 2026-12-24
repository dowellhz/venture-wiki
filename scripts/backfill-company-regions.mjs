import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import runtimeConfig from "../shared/runtime-config.js";
import cliOutput from "../shared/cli-output.js";

const require = createRequire(import.meta.url);
const { createPostgresRepairBackfillDataAccess } = require("../storage/data-access/postgres-runtime-data-access.js");
const { applyCompanyRegionFields } = require("../shared/company-region-field.js");
const { loadEnvFile } = runtimeConfig;
const { writeStdout } = cliOutput;

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
await loadEnvFile(path.join(repoRoot, ".env")).catch(() => {});

const apply = process.argv.includes("--apply");
const force = process.argv.includes("--force");
const store = createPostgresRepairBackfillDataAccess({ appendAuditEvent: async () => {} });
if (!store.isEnabled()) throw new Error("DATABASE_URL 未配置");

const stats = { entries: 0, usCompanies: 0, changed: 0, counts: { CN: 0, OVERSEAS: 0, UNKNOWN: 0 } };
try {
  await store.ensureSchema();
  const [entries, usCompanies] = await Promise.all([
    store.readEntriesByType("公司"),
    store.readUsCompanyRecords()
  ]);
  stats.entries = entries.length;
  stats.usCompanies = usCompanies.length;

  for (const item of [...entries, ...usCompanies]) {
    const next = applyCompanyRegionFields(item, { force });
    stats.counts[next.companyRegion] = (stats.counts[next.companyRegion] || 0) + 1;
    if (next === item) continue;
    stats.changed += 1;
    if (!apply) continue;
    if (item.type === "US公司") await store.upsertUsCompanyRecord(next);
    else await store.updateCompanyRegion(item.id, {
      companyRegion: next.companyRegion,
      companyRegionDetails: next.companyRegionDetails
    }, { owner: "company.region.backfill" });
  }

  writeStdout(JSON.stringify({ ok: true, apply, force, ...stats }, null, 2));
} finally {
  await store.close?.().catch(() => {});
}
