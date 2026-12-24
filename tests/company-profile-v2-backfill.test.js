"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const {
  buildCompanyProfileBackfillCandidate
} = require("../shared-company/company-profile-backfill-service.js");
const {
  applyCompanyProfileProjection
} = require("../company/company-profile-adapter.js");

function records(prefix, count, type) {
  return Array.from({ length: count }, (_, index) => ({
    id: `${prefix}_${index + 1}`,
    type,
    title: `${prefix} ${index + 1}`,
    nameEn: type === "US公司" ? `${prefix} ${index + 1}` : "",
    updatedAt: new Date(Date.parse("2026-07-01T00:00:00.000Z") + index * 86400000).toISOString(),
    sections: {
      公司简介: `${prefix} ${index + 1} 提供企业服务。`,
      产品与服务: `${prefix} ${index + 1} 产品。`
    }
  }));
}

test("company profile backfill candidate is deterministic and does not mutate input", () => {
  const input = records("company", 1, "公司")[0];
  const before = structuredClone(input);
  const first = buildCompanyProfileBackfillCandidate(input, {
    library: "company",
    projectRecord: applyCompanyProfileProjection
  });
  const second = buildCompanyProfileBackfillCandidate(input, {
    library: "company",
    projectRecord: applyCompanyProfileProjection
  });

  assert.equal(first.changed, true);
  assert.equal(first.afterHash, second.afterHash);
  assert.equal(first.next.companyProfile.schemaVersion, 2);
  assert.deepEqual(input, before);
});

test("company profile v2 backfill defaults to dry-run and is idempotent after execute", async () => {
  const { parseArgs, runBackfill } = await import("../scripts/backfill-company-profile-v2.mjs");
  const company = records("company", 1, "公司");
  const overseas = records("overseas", 1, "US公司");
  const writes = [];
  const versions = [];
  const operations = [];
  const audits = [];
  const store = {
    readEntriesByType: async () => company,
    readUsCompanyRecords: async () => overseas,
    commitCompanyProfileV2Backfill: async ({ nextEntry: next }) => {
      company[0] = structuredClone(next);
      writes.push(["company", next.id]);
      versions.push(["company", next.id]);
      operations.push(["command", "company", next.id]);
      return { ok: true, versionId: `${next.id}:version_1` };
    },
    commitUsCompanyProfileV2Backfill: async ({ nextCompany: next }) => {
      overseas[0] = structuredClone(next);
      writes.push(["overseas", next.id]);
      versions.push(["overseas", next.id]);
      operations.push(["command", "overseas", next.id]);
      return { ok: true, versionId: `${next.id}:version_1` };
    },
    recordAuditEvent: async (event) => audits.push(event)
  };

  assert.deepEqual(parseArgs(["--library", "all", "--limit", "1"]), {
    execute: false,
    expectedCommit: "",
    ids: [],
    library: "all",
    limit: 1,
    help: false
  });
  const dryRun = await runBackfill(store, {
    execute: false,
    ids: [],
    library: "all",
    limit: 1
  });
  assert.equal(dryRun.mode, "dry-run");
  assert.equal(dryRun.changed, 2);
  assert.equal(writes.length, 0);
  assert.equal(audits.length, 0);

  const first = await runBackfill(store, {
    execute: true,
    ids: [],
    library: "all",
    limit: 1
  });
  assert.equal(first.written, 2);
  assert.equal(versions.length, 2);
  assert.equal(audits.length, 1);
  assert.deepEqual(operations, [
    ["command", "company", "company_1"],
    ["command", "overseas", "overseas_1"]
  ]);

  const second = await runBackfill(store, {
    execute: true,
    ids: [],
    library: "all",
    limit: 1
  });
  assert.equal(second.changed, 0);
  assert.equal(second.written, 0);
});

test("company profile v2 backfill does not mutate a record when versioning fails", async () => {
  const { runBackfill } = await import("../scripts/backfill-company-profile-v2.mjs");
  let writes = 0;
  const result = await runBackfill({
    readEntriesByType: async () => records("company", 1, "公司"),
    commitCompanyProfileV2Backfill: async () => {
      return { ok: false, error: "version unavailable" };
    },
    recordAuditEvent: async () => {}
  }, {
    execute: true,
    ids: [],
    library: "company",
    limit: 1
  });

  assert.equal(result.ok, false);
  assert.equal(result.failed, 1);
  assert.equal(writes, 0);
});

test("company profile v2 canary preview selects twenty records per library", async () => {
  const { runBackfill } = await import("../scripts/backfill-company-profile-v2.mjs");
  const result = await runBackfill({
    readEntriesByType: async () => records("company", 25, "公司"),
    readUsCompanyRecords: async () => records("overseas", 25, "US公司")
  }, {
    execute: false,
    ids: [],
    library: "all",
    limit: 20
  });

  assert.equal(result.total, 40);
  assert.equal(result.company, 20);
  assert.equal(result.overseas, 20);
});

test("company profile v2 execute requires an explicit bounded target", async () => {
  const { parseArgs } = await import("../scripts/backfill-company-profile-v2.mjs");
  assert.throws(() => parseArgs(["--execute"]), /requires --id/);
});

test("company profile v2 dry-run script does not initialize or mutate schema", () => {
  const source = fs.readFileSync(
    path.join(__dirname, "../scripts/backfill-company-profile-v2.mjs"),
    "utf8"
  );
  assert.doesNotMatch(source, /\.ensureSchema\s*\(/);
});

test("shared company backfill service stays domain agnostic", () => {
  const source = fs.readFileSync(
    path.join(__dirname, "../shared-company/company-profile-backfill-service.js"),
    "utf8"
  );
  assert.doesNotMatch(source, /require\(["']\.\.\/(?:company|us-company)\//);
  assert.match(source, /projectRecord/);
});
