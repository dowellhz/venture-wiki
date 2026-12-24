const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createIndustryReportRecord,
  createLegacyIndustryEntry,
  createLegacySpeedEntry,
  fullSpeedBody,
  fullIndustryBody
} = require("./fixtures/legacy-report-entries.js");

function createBackfillStore({ brokenRef = false } = {}) {
  let entry = createLegacyIndustryEntry();
  const report = createIndustryReportRecord();
  const applied = [];
  return {
    applied,
    findLegacyReportEntryCandidates: async () => [entry.id],
    readReportEntryAuditBundle: async () => ({
      entry,
      report,
      refs: {
        reportContent: brokenRef
          ? { ref: report.reportRef, exists: false, body: "", bytes: 0, error: "missing content object" }
          : { ref: report.reportRef, exists: true, body: fullIndustryBody, bytes: Buffer.byteLength(fullIndustryBody), error: "" },
        entryContent: { ref: "", exists: false, body: "", bytes: 0, error: "" }
      }
    }),
    applyReportEntryBackfill: async (entryId, patch) => {
      applied.push({ entryId, patch });
      entry = { ...entry, ...patch };
      return { ok: true, changed: true, entryId, patch };
    }
  };
}

test("legacy data backfill parses apply options", async () => {
  const { parseArgs } = await import("../scripts/backfill-legacy-data.mjs");

  const options = parseArgs(["--domain", "all", "--entry-id", "entry_1", "--limit", "10", "--apply", "--json", "--summary-only", "--fail-on", "repairable", "--allow-retired-apply", "--backup-note", "snapshot ok"], {});

  assert.equal(options.domain, "all");
  assert.deepEqual(options.entryIds, ["entry_1"]);
  assert.equal(options.limit, 10);
  assert.equal(options.apply, true);
  assert.equal(options.json, true);
  assert.equal(options.summaryOnly, true);
  assert.equal(options.failOn, "repairable");
  assert.equal(options.allowRetiredApply, true);
  assert.equal(options.backupNote, "snapshot ok");
});

test("legacy data backfill dry-run does not write patch", async () => {
  const { runLegacyDataBackfill } = await import("../scripts/backfill-legacy-data.mjs");
  const store = createBackfillStore();

  const result = await runLegacyDataBackfill({ store, limit: 1, apply: false });

  assert.equal(result.apply, false);
  assert.equal(result.planned, 1);
  assert.equal(result.changed, 0);
  assert.equal(store.applied.length, 0);
  assert.equal(result.entries[0].patch.renderMode, "markdown");
  assert.equal(result.entries[0].patch.industryReportId, "industry_report_entry_legacy_industry");
});

test("legacy data backfill apply writes deterministic metadata and reruns audit", async () => {
  const { runLegacyDataBackfill } = await import("../scripts/backfill-legacy-data.mjs");
  const store = createBackfillStore();

  const result = await runLegacyDataBackfill({ store, limit: 1, apply: true });

  assert.equal(result.apply, true);
  assert.equal(result.planned, 1);
  assert.equal(result.changed, 1);
  assert.equal(store.applied.length, 1);
  assert.equal(store.applied[0].patch.renderMode, "markdown");
  assert.equal(store.applied[0].patch.companyIntroRef, "objects/entries/entry_legacy_industry/companyIntro.md");
  assert.equal(store.applied[0].patch.companyIntro, undefined);
  assert.equal(result.postAudit.summary.blocking, 0);
});

test("legacy data backfill applies inline speed markdown metadata without report record", async () => {
  const { runLegacyDataBackfill } = await import("../scripts/backfill-legacy-data.mjs");
  let entry = createLegacySpeedEntry({ companyIntro: fullSpeedBody, sourceIds: [] });
  const applied = [];
  const store = {
    findLegacyReportEntryCandidates: async () => [entry.id],
    readReportEntryAuditBundle: async () => ({
      entry,
      report: null,
      refs: {
        reportContent: { ref: "", exists: false, body: "", bytes: 0, error: "" },
        entryContent: { ref: "", exists: false, body: "", bytes: 0, error: "" }
      }
    }),
    applyReportEntryBackfill: async (entryId, patch) => {
      applied.push({ entryId, patch });
      entry = { ...entry, ...patch };
      return { ok: true, changed: true, entryId, patch };
    }
  };

  const result = await runLegacyDataBackfill({ store, limit: 1, apply: true });

  assert.equal(result.ok, true);
  assert.equal(result.changed, 1);
  assert.equal(applied[0].patch.renderMode, "markdown");
  assert.equal(applied[0].patch.industryReportId, "industry_report_entry_legacy_speed");
  assert.equal(applied[0].patch.companyIntroPreview, fullSpeedBody.slice(0, 500));
  assert.equal(result.postAudit.summary.blocking, 0);
  assert.equal(result.postAudit.summary.repairs, 0);
});

test("legacy data backfill does not apply when report ref is broken", async () => {
  const { runLegacyDataBackfill } = await import("../scripts/backfill-legacy-data.mjs");
  const store = createBackfillStore({ brokenRef: true });

  const result = await runLegacyDataBackfill({ store, limit: 1, apply: true });

  assert.equal(result.ok, false);
  assert.equal(result.changed, 0);
  assert.equal(store.applied.length, 0);
  assert.equal(result.entries[0].canApply, false);
  assert.ok(result.entries[0].blockingIssues.some((issue) => issue.code === "report.ref.broken"));
});

test("legacy data backfill dry-run reports blocking issues without applying changes", async () => {
  const { runLegacyDataBackfill } = await import("../scripts/backfill-legacy-data.mjs");
  const store = createBackfillStore({ brokenRef: true });

  const result = await runLegacyDataBackfill({ store, limit: 1, apply: false });

  assert.equal(result.ok, false);
  assert.equal(result.apply, false);
  assert.equal(result.changed, 0);
  assert.equal(store.applied.length, 0);
  assert.equal(result.entries[0].applied, false);
});

test("legacy data backfill applies source-link patch", async () => {
  const { runLegacyDataBackfill } = await import("../scripts/backfill-legacy-data.mjs");
  let entry = { id: "entry1", title: "测试公司", type: "公司", sourceIds: "src1" };
  let source = { id: "src1", usedBy: "" };
  const applied = [];
  const store = {
    findSourceLinkCandidates: async () => [entry.id],
    readSourceLinkAuditBundle: async () => ({ entry, sources: [source] }),
    applySourceLinkBackfill: async (entryId, patch) => {
      applied.push({ entryId, patch });
      entry = { ...entry, ...(patch.entryPatch || {}) };
      source = { ...source, ...(patch.sourcePatches[0]?.patch || {}) };
    }
  };

  const result = await runLegacyDataBackfill({ store, domain: "source-link", apply: true });

  assert.equal(result.changed, 1);
  assert.equal(applied[0].patch.entryPatch.sourceIds[0], "src1");
  assert.deepEqual(applied[0].patch.sourcePatches[0], { sourceId: "src1", patch: { usedBy: ["entry1"] } });
  assert.equal(result.postAudit.summary.repairs, 0);
});

test("legacy data backfill applies legacy-job-state migration", async () => {
  const { runLegacyDataBackfill } = await import("../scripts/backfill-legacy-data.mjs");
  let legacyJobs = [{ id: "job1", type: "ingest-materials", status: "queued" }];
  let jobs = [];
  const store = {
    readLegacyJobStateBundle: async () => ({ legacyJobs, jobs }),
    applyLegacyJobStateBackfill: async (patch) => {
      jobs = jobs.concat(patch.jobsToUpsert);
      if (patch.clearLegacyJobs) legacyJobs = [];
    }
  };

  const result = await runLegacyDataBackfill({ store, domain: "legacy-job-state", apply: true });

  assert.equal(result.changed, 1);
  assert.equal(jobs[0].id, "job1");
  assert.deepEqual(legacyJobs, []);
  assert.equal(result.postAudit.summary.repairs, 0);
});

test("legacy data backfill applies empty person-derived containers", async () => {
  const { runLegacyDataBackfill } = await import("../scripts/backfill-legacy-data.mjs");
  let entry = { id: "person_1", type: "人物", title: "张三", personFacts: [], personProfile: null };
  const applied = [];
  const store = {
    findPersonDerivedCandidates: async () => [entry.id],
    readPersonDerivedAuditBundle: async () => ({ entry }),
    applyPersonDerivedBackfill: async (entryId, patch) => {
      applied.push({ entryId, patch });
      entry = { ...entry, ...patch };
    }
  };

  const result = await runLegacyDataBackfill({ store, domain: "person-derived", apply: true });

  assert.equal(result.changed, 1);
  assert.deepEqual(applied, [{ entryId: "person_1", patch: { personProfile: {} } }]);
  assert.equal(result.postAudit.summary.repairs, 0);
});

test("legacy data backfill persists refreshed company-name evidence", async () => {
  const { runLegacyDataBackfill } = await import("../scripts/backfill-legacy-data.mjs");
  let entry = {
    id: "company_1",
    type: "公司",
    title: "蓝海智能",
    companyIntroData: { basicInfo: { 公司名称: "蓝海智能" } },
    companyAliases: [],
    fieldEvidence: [{ fieldLabel: "公司名称", status: "weak", sources: [], reasons: ["证据不足"] }]
  };
  const sources = [{ id: "source_1", title: "蓝海智能官网", parsedText: "蓝海智能是一家人工智能公司。" }];
  const store = {
    findCompanyProfileCandidates: async () => [entry.id],
    readCompanyProfileAuditBundle: async () => ({ entry, sources }),
    applyCompanyProfileBackfill: async (_entryId, patch) => {
      entry = { ...entry, ...patch };
    }
  };

  const result = await runLegacyDataBackfill({ store, domain: "company-profile", apply: true });

  assert.equal(result.changed, 1);
  assert.equal(entry.fieldEvidence[0].status, "verified");
  assert.equal(entry.fieldEvidence[0].sources[0].sourceId, "source_1");
  assert.equal(result.postAudit.summary.repairs, 0);
});

test("legacy data backfill supports all domains in summary-only mode", async () => {
  const { runLegacyDataBackfill } = await import("../scripts/backfill-legacy-data.mjs");
  const store = {
    findLegacyReportEntryCandidates: async () => [],
    findSourceLinkCandidates: async () => [],
    readLegacyJobStateBundle: async () => ({ legacyJobs: [], jobs: [] }),
    findPersonDerivedCandidates: async () => [],
    findCompanyProfileCandidates: async () => []
  };

  const result = await runLegacyDataBackfill({ store, domain: "all", summaryOnly: true });

  assert.equal(result.ok, true);
  assert.equal(result.checked, 1);
  assert.equal(result.entries, undefined);
  assert.equal(result.domains.length, 5);
});

test("legacy data backfill dry-run uses batch bundles without single-record reads", async () => {
  const { runLegacyDataBackfill } = await import("../scripts/backfill-legacy-data.mjs");
  const entries = [
    { id: "company_1", type: "公司", title: "甲公司", companyAliases: [] },
    { id: "company_2", type: "公司", title: "乙公司", companyAliases: [] }
  ];
  let singleReads = 0;
  const store = {
    findCompanyProfileCandidates: async () => entries.map((item) => item.id),
    readCompanyProfileAuditBundles: async (ids) => new Map(
      ids.map((id) => [id, { entry: entries.find((item) => item.id === id), sources: [] }])
    ),
    readCompanyProfileAuditBundle: async () => {
      singleReads += 1;
      return null;
    }
  };

  const result = await runLegacyDataBackfill({
    store,
    domain: "company-profile",
    apply: false,
    summaryOnly: true
  });

  assert.equal(result.checked, 2);
  assert.equal(singleReads, 0);
});

test("legacy data backfill blocks apply for retired domains", async () => {
  const { runLegacyDataBackfill } = await import("../scripts/backfill-legacy-data.mjs");
  const store = createBackfillStore();
  const governanceManifest = {
    "report-entry": { lifecycleStatus: "retired" }
  };

  const result = await runLegacyDataBackfill({ store, domain: "report-entry", apply: true, governanceManifest });

  assert.equal(result.ok, false);
  assert.equal(result.changed, 0);
  assert.equal(store.applied.length, 0);
  assert.equal(result.lifecycleStatus, "retired");
  assert.match(result.error, /retired domain/);
});

test("legacy data backfill can explicitly override retired apply guard", async () => {
  const { runLegacyDataBackfill } = await import("../scripts/backfill-legacy-data.mjs");
  const store = createBackfillStore();
  const governanceManifest = {
    "report-entry": { lifecycleStatus: "retired" }
  };

  const result = await runLegacyDataBackfill({
    store,
    domain: "report-entry",
    apply: true,
    allowRetiredApply: true,
    governanceManifest
  });

  assert.equal(result.ok, true);
  assert.equal(result.changed, 1);
  assert.equal(store.applied.length, 1);
});
