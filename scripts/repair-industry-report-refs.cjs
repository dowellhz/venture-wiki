#!/usr/bin/env node

const { writeStdout, writeStderr } = require("../shared/cli-output.js");
const fs = require("node:fs");
const path = require("node:path");
const { loadEnvFile } = require("../shared/runtime-config.js");
const {
  createPostgresReportRepairRuntimeStorage
} = require("../storage/data-access/postgres-runtime-data-access.js");

async function main() {
  await loadEnvFile(path.join(__dirname, "..", ".env"));
  const { store } = createPostgresReportRepairRuntimeStorage({});
  if (!store.isEnabled()) {
    throw new Error("DATABASE_URL is not configured");
  }

  try {
    await store.ensureSchema();
    const requestedIds = process.argv.slice(2).map((id) => String(id || "").trim()).filter(Boolean);
    const targets = requestedIds.length
      ? requestedIds
      : await store.findIndustryReportReferenceRepairTargets();
    const repaired = [];

    for (const entryId of targets) {
      const ref = `objects/entries/${entryId}/companyIntro.md`;
      const filePath = path.join(__dirname, "..", "data", ref);
      if (!fs.existsSync(filePath)) {
        repaired.push({ entryId, ok: false, error: `missing ${ref}` });
        continue;
      }

      const text = fs.readFileSync(filePath, "utf8");
      const bytes = Buffer.byteLength(text);
      if (!bytes) {
        repaired.push({ entryId, ok: false, error: "empty report file" });
        continue;
      }

      const preview = text.slice(0, 500);
      const reportId = `industry_report_${entryId}`;
      const commit = await store.commitIndustryReportReferenceRepair({
        entryId, reportId, ref, bytes, preview
      });
      if (!commit?.ok) {
        repaired.push({ entryId, ok: false, error: commit?.error || "repair commit failed" });
        continue;
      }

      const hydrated = await store.readEntryById(entryId);
      repaired.push({
        entryId,
        ok: true,
        ref,
        bytes,
        hydratedLength: String(hydrated?.companyIntro || "").length
      });
    }

    writeStdout(JSON.stringify({ repaired }, null, 2));
  } finally {
    await store.close?.();
  }
}

main().catch((error) => {
  writeStderr(error.stack || error.message || error);
  process.exit(1);
});
