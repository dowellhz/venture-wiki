const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createIndustryReportRecord,
  createLegacyIndustryEntry,
  createLegacySpeedEntry,
  fullSpeedBody,
  fullIndustryBody
} = require("./fixtures/legacy-report-entries.js");

test("legacy data audit parses report-entry options", async () => {
  const { parseArgs } = await import("../scripts/audit-legacy-data.mjs");

  const options = parseArgs(["--domain", "source-link", "--entry-id", "entry_1", "--entry-id", "entry_2", "--limit", "3", "--json", "--strict", "--summary-only", "--fail-on", "repairable"], {});

  assert.equal(options.domain, "source-link");
  assert.deepEqual(options.entryIds, ["entry_1", "entry_2"]);
  assert.equal(options.limit, 3);
  assert.equal(options.json, true);
  assert.equal(options.strict, true);
  assert.equal(options.summaryOnly, true);
  assert.equal(options.failOn, "repairable");
});

test("legacy data audit closes its owned store only after asynchronous queries finish", async () => {
  const { runLegacyDataAudit } = await import("../scripts/audit-legacy-data.mjs");
  let releaseQuery;
  let queryFinished = false;
  let closed = false;
  const queryGate = new Promise((resolve) => {
    releaseQuery = () => {
      queryFinished = true;
      resolve([]);
    };
  });
  const store = {
    findCompanyProfileCandidates: async () => queryGate,
    close: async () => {
      assert.equal(queryFinished, true, "store closed before the audit query finished");
      closed = true;
    }
  };

  const pendingAudit = runLegacyDataAudit({
    domain: "company-profile",
    storeFactory: async () => store
  });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(closed, false);
  releaseQuery();
  const result = await pendingAudit;

  assert.equal(result.ok, true);
  assert.equal(closed, true);
});

test("legacy data audit reports repairable legacy report fields", async () => {
  const { runLegacyDataAudit } = await import("../scripts/audit-legacy-data.mjs");
  const entry = createLegacyIndustryEntry();
  const report = createIndustryReportRecord();
  const store = {
    findLegacyReportEntryCandidates: async () => [entry.id],
    readReportEntryAuditBundle: async () => ({
      entry,
      report,
      refs: {
        reportContent: { ref: report.reportRef, exists: true, body: fullIndustryBody, bytes: Buffer.byteLength(fullIndustryBody), error: "" },
        entryContent: { ref: "", exists: false, body: "", bytes: 0, error: "" }
      }
    })
  };

  const result = await runLegacyDataAudit({ store, limit: 5 });

  assert.equal(result.ok, true);
  assert.equal(result.checked, 1);
  assert.equal(result.summary.blocking, 0);
  assert.ok(result.summary.repairable >= 3);
  assert.ok(result.repairs.some((repair) => repair.code === "entry.report.render_mode_missing"));
  assert.ok(result.repairs.some((repair) => repair.code === "report.ref.entry_fields_missing"));
});

test("legacy data audit reports refreshable weak company-name evidence", async () => {
  const { runLegacyDataAudit } = await import("../scripts/audit-legacy-data.mjs");
  const entry = {
    id: "company_1",
    type: "公司",
    title: "蓝海智能",
    companyIntroData: { basicInfo: { 公司名称: "蓝海智能" } },
    companyAliases: [],
    fieldEvidence: [{ fieldLabel: "公司名称", status: "weak", sources: [], reasons: ["证据不足"] }]
  };
  const store = {
    findCompanyProfileCandidates: async () => [entry.id],
    readCompanyProfileAuditBundle: async () => ({
      entry,
      sources: [{ id: "source_1", title: "蓝海智能官网", parsedText: "蓝海智能是一家人工智能公司。" }]
    })
  };

  const result = await runLegacyDataAudit({ store, domain: "company-profile", failOn: "repairable" });

  assert.equal(result.summary.repairs, 1);
  assert.equal(result.repairs[0].code, "company_profile.company_name_evidence_stale");
});

test("legacy data audit accepts inline speed markdown entries without report record", async () => {
  const { runLegacyDataAudit } = await import("../scripts/audit-legacy-data.mjs");
  const entry = createLegacySpeedEntry({ companyIntro: fullSpeedBody, sourceIds: [] });
  const store = {
    findLegacyReportEntryCandidates: async () => [entry.id],
    readReportEntryAuditBundle: async () => ({
      entry,
      report: null,
      refs: {
        reportContent: { ref: "", exists: false, body: "", bytes: 0, error: "" },
        entryContent: { ref: "", exists: false, body: "", bytes: 0, error: "" }
      }
    })
  };

  const result = await runLegacyDataAudit({ store, limit: 5 });

  assert.equal(result.ok, true);
  assert.equal(result.summary.blocking, 0);
  assert.ok(result.repairs.some((repair) => repair.code === "entry.report.render_mode_missing"));
  assert.ok(result.repairs.some((repair) => repair.code === "entry.report.id_missing"));
  assert.ok(result.repairs.some((repair) => repair.code === "entry.content.preview_missing"));
  assert.equal(result.issues.some((issue) => issue.code === "report.record.missing"), false);
});

test("legacy data audit can fail on repairable issues for deployment gates", async () => {
  const { runLegacyDataAudit } = await import("../scripts/audit-legacy-data.mjs");
  const entry = createLegacyIndustryEntry();
  const report = createIndustryReportRecord();
  const store = {
    findLegacyReportEntryCandidates: async () => [entry.id],
    readReportEntryAuditBundle: async () => ({
      entry,
      report,
      refs: {
        reportContent: { ref: report.reportRef, exists: true, body: fullIndustryBody, bytes: Buffer.byteLength(fullIndustryBody), error: "" },
        entryContent: { ref: "", exists: false, body: "", bytes: 0, error: "" }
      }
    })
  };

  const result = await runLegacyDataAudit({ store, failOn: "repairable" });

  assert.equal(result.ok, false);
  assert.equal(result.failOn, "repairable");
  assert.equal(result.summary.blocking, 0);
  assert.ok(result.summary.repairable > 0);
});

test("legacy data audit reports broken report ref as blocking", async () => {
  const { analyzeLegacyReportEntryBundle } = await import("../scripts/audit-legacy-data.mjs");
  const entry = createLegacyIndustryEntry();
  const report = createIndustryReportRecord();

  const result = analyzeLegacyReportEntryBundle({
    entry,
    report,
    refs: {
      reportContent: { ref: report.reportRef, exists: false, body: "", bytes: 0, error: "missing content object" },
      entryContent: { ref: "", exists: false, body: "", bytes: 0, error: "" }
    }
  });

  assert.ok(result.issues.some((issue) => issue.code === "report.ref.broken" && issue.severity === "blocking"));
});

test("legacy data audit supports source-link domain", async () => {
  const { runLegacyDataAudit } = await import("../scripts/audit-legacy-data.mjs");
  const store = {
    findSourceLinkCandidates: async () => ["entry1"],
    readSourceLinkAuditBundle: async () => ({
      entry: { id: "entry1", title: "测试公司", type: "公司", sourceIds: "src1" },
      sources: [{ id: "src1", usedBy: "" }]
    })
  };

  const result = await runLegacyDataAudit({ store, domain: "source-link", limit: 1 });

  assert.equal(result.ok, true);
  assert.equal(result.checked, 1);
  assert.equal(result.entries[0].entryId, "entry1");
  assert.ok(result.repairs.some((repair) => repair.code === "source_link.entry_source_ids_invalid"));
});

test("legacy data audit supports legacy-job-state domain", async () => {
  const { runLegacyDataAudit } = await import("../scripts/audit-legacy-data.mjs");
  const store = {
    readLegacyJobStateBundle: async () => ({
      legacyJobs: [{ id: "job1", type: "ingest-materials", status: "queued" }],
      jobs: []
    })
  };

  const result = await runLegacyDataAudit({ store, domain: "legacy-job-state" });

  assert.equal(result.ok, true);
  assert.equal(result.checked, 1);
  assert.equal(result.entries[0].entryId, "wiki_app_state.jobs");
  assert.ok(result.repairs.some((repair) => repair.code === "legacy_job_state.job_table_missing_legacy_job"));
});

test("legacy data audit supports all domains with summary-only output", async () => {
  const { runLegacyDataAudit } = await import("../scripts/audit-legacy-data.mjs");
  const store = {
    findLegacyReportEntryCandidates: async () => [],
    findSourceLinkCandidates: async () => [],
    readLegacyJobStateBundle: async () => ({ legacyJobs: [], jobs: [] }),
    findPersonDerivedCandidates: async () => [],
    findCompanyProfileCandidates: async () => []
  };

  const result = await runLegacyDataAudit({ store, domain: "all", summaryOnly: true });

  assert.equal(result.ok, true);
  assert.equal(result.checked, 1);
  assert.equal(result.domains.length, 5);
  assert.equal(result.entries, undefined);
  assert.equal(result.domains.every((item) => item.entries === undefined), true);
  assert.equal(result.issues, undefined);
  assert.equal(result.repairs, undefined);
});

test("legacy data audit uses a domain batch bundle reader when available", async () => {
  const { runLegacyDataAudit } = await import("../scripts/audit-legacy-data.mjs");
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

  const result = await runLegacyDataAudit({ store, domain: "company-profile", summaryOnly: true });

  assert.equal(result.checked, 2);
  assert.equal(singleReads, 0);
});

test("legacy source-link audit uses a batch bundle reader when available", async () => {
  const { runLegacyDataAudit } = await import("../scripts/audit-legacy-data.mjs");
  let singleReads = 0;
  const store = {
    findSourceLinkCandidates: async () => ["entry_1"],
    readSourceLinkAuditBundles: async () => new Map([[
      "entry_1",
      {
        entry: { id: "entry_1", sourceIds: ["source_1"] },
        sources: [{ id: "source_1", usedBy: ["entry_1"] }],
        reverseSourceIds: ["source_1"]
      }
    ]]),
    readSourceLinkAuditBundle: async () => {
      singleReads += 1;
      return null;
    }
  };

  const result = await runLegacyDataAudit({ store, domain: "source-link", summaryOnly: true });

  assert.equal(result.checked, 1);
  assert.equal(singleReads, 0);
});
