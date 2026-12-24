const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresLegacyDataAuditStore } = require("../storage/postgres/legacy-data/postgres-legacy-data-audit-store.js");
const {
  createLegacyIndustryEntry,
  fullIndustryBody
} = require("./fixtures/legacy-report-entries.js");

test("legacy data audit store finds report entry candidates", async () => {
  const calls = [];
  const store = createPostgresLegacyDataAuditStore({
    query: async (sql, params) => {
      calls.push({ sql, params });
      assert.match(sql, /wiki_entries/);
      assert.match(sql, /wiki_industry_reports/);
      return { rows: [{ id: "entry_1" }, { id: "entry_2" }] };
    }
  });

  const ids = await store.findLegacyReportEntryCandidates({ limit: 2, entryIds: ["entry_1"] });

  assert.deepEqual(ids, ["entry_1", "entry_2"]);
  assert.deepEqual(calls[0].params, [["行业", "速递"], ["entry_1"], 2]);
});

test("legacy data audit store reads report entry bundle and content status", async () => {
  const entry = createLegacyIndustryEntry();
  const store = createPostgresLegacyDataAuditStore({
    query: async (sql) => {
      if (/FROM wiki_entries/.test(sql)) return { rows: [{ id: entry.id, entry_type: entry.type, data: entry }] };
      if (/FROM wiki_industry_reports/.test(sql)) {
        return {
          rows: [{
            id: "industry_report_entry_legacy_industry",
            entry_id: entry.id,
            title: entry.title,
            research_template: "industry_overview",
            status: "已发布",
            report_ref: "objects/entries/entry_legacy_industry/companyIntro.md",
            report_preview: "# 摘要",
            report_bytes: Buffer.byteLength(fullIndustryBody),
            data: { sourceIds: ["src_1"] }
          }]
        };
      }
      return { rows: [] };
    },
    entryContentStore: {
      readContent: async () => fullIndustryBody
    }
  });

  const bundle = await store.readReportEntryAuditBundle(entry.id);

  assert.equal(bundle.entry.id, entry.id);
  assert.equal(bundle.report.entryId, entry.id);
  assert.equal(bundle.refs.reportContent.exists, true);
  assert.equal(bundle.refs.reportContent.bytes, Buffer.byteLength(fullIndustryBody));
});

test("legacy data audit store applies jsonb patch only when patch is non-empty", async () => {
  const commands = [];
  const store = createPostgresLegacyDataAuditStore({
    query: async () => ({ rows: [] }),
    readEntryById: async (entryId) => ({ id: entryId, entryRevision: 4 }),
    commitEntryMaintenancePatch: async (command) => {
      commands.push(command);
      return { ok: true, revision: 5 };
    }
  });

  assert.deepEqual(await store.applyReportEntryBackfill("entry_1", {}), { ok: true, entryId: "entry_1", changed: false });
  const result = await store.applyReportEntryBackfill("entry_1", { renderMode: "markdown", skipped: undefined });

  assert.equal(result.changed, true);
  assert.equal(commands.length, 1);
  assert.equal(commands[0].expectedRevision, 4);
  assert.deepEqual(commands[0].patch, { renderMode: "markdown" });
  assert.deepEqual(commands[0].changedFields, ["renderMode"]);
});

test("legacy data audit store fails closed without the Entry maintenance command", async () => {
  const store = createPostgresLegacyDataAuditStore({ query: async () => ({ rows: [] }) });
  await assert.rejects(
    store.applyCompanyProfileBackfill("entry_1", { companyIntro: "patch" }),
    /revision-fenced Entry command/
  );
});

test("legacy data audit store reads source-link bundle and applies source patches", async () => {
  const entry = { id: "entry1", title: "测试公司", sourceIds: ["src1"] };
  const source = { id: "src1", usedBy: [] };
  const calls = [];
  const commands = [];
  const store = createPostgresLegacyDataAuditStore({
    query: async (sql, params) => {
      calls.push({ sql, params });
      if (/FROM wiki_entries/.test(sql)) return { rows: [{ data: entry }] };
      if (/FROM wiki_sources_core/.test(sql)) return { rows: [{ data: source }] };
      return { rows: [] };
    },
    readEntryById: async () => ({ ...entry, entryRevision: 3 }),
    commitEntrySourceLinkMaintenance: async (command) => {
      commands.push(command);
      return { ok: true, changed: true, revision: 4 };
    }
  });

  const bundle = await store.readSourceLinkAuditBundle("entry1");
  await store.applySourceLinkBackfill("entry1", {
    entryPatch: { sourceIds: ["src1"] },
    sourcePatches: [{ sourceId: "src1", patch: { usedBy: ["entry1"] } }]
  });

  assert.equal(bundle.entry.id, "entry1");
  assert.equal(bundle.sources[0].id, "src1");
  assert.equal(commands[0].expectedRevision, 3);
  assert.deepEqual(commands[0].entryPatch, { sourceIds: ["src1"] });
  assert.deepEqual(commands[0].sourcePatches, [{ sourceId: "src1", patch: { usedBy: ["entry1"] } }]);
});

test("legacy data audit store fails closed without the Entry/Source command", async () => {
  const store = createPostgresLegacyDataAuditStore({ query: async () => ({ rows: [] }) });
  await assert.rejects(
    store.applySourceLinkBackfill("entry1", { entryPatch: { sourceIds: ["src1"] } }),
    /revision-fenced Entry\/Source command/
  );
});

test("legacy data audit store reads and migrates legacy job state", async () => {
  const calls = [];
  const store = createPostgresLegacyDataAuditStore({
    query: async (sql, params) => {
      calls.push({ sql, params });
      if (/FROM wiki_app_state/.test(sql)) return { rows: [{ value: [{ id: "job1", type: "ingest-materials", status: "queued" }] }] };
      if (/FROM wiki_jobs/.test(sql)) return { rows: [] };
      return { rows: [] };
    }
  });

  const bundle = await store.readLegacyJobStateBundle();
  await store.applyLegacyJobStateBackfill({
    jobsToUpsert: [{ id: "job1", type: "ingest-materials", status: "queued" }],
    clearLegacyJobs: true
  });

  assert.equal(bundle.legacyJobs[0].id, "job1");
  assert.ok(calls.some((call) => /INSERT INTO wiki_jobs/.test(call.sql)));
  assert.ok(calls.some((call) => /INSERT INTO wiki_app_state/.test(call.sql)));
});

test("legacy job migration inserts only and cannot overwrite an authoritative concurrent job", async () => {
  const calls = [];
  const store = createPostgresLegacyDataAuditStore({
    query: async (sql, params) => {
      calls.push({ sql, params });
      if (/INSERT INTO wiki_jobs/.test(sql)) return { rows: [], rowCount: 0 };
      return { rows: [] };
    }
  });

  const result = await store.applyLegacyJobStateBackfill({
    jobsToUpsert: [{ id: "job1", type: "ingest-materials", status: "queued", checkpoint: { stale: true } }],
    clearLegacyJobs: true
  });

  const insertCall = calls.find((call) => /INSERT INTO wiki_jobs/.test(call.sql));
  assert.match(insertCall.sql, /ON CONFLICT \(id\) DO NOTHING/);
  assert.doesNotMatch(insertCall.sql, /DO UPDATE/);
  assert.equal(result.jobsInserted, 0);
  assert.equal(result.authoritativeConflicts, 1);
  assert.equal(result.clearedLegacyJobs, true);
});

test("legacy job migration uses the injected transaction boundary", async () => {
  const statements = [];
  const client = {
    query: async (sql) => {
      statements.push(sql.trim());
      if (/INSERT INTO wiki_jobs/.test(sql)) return { rows: [{ id: "job1" }], rowCount: 1 };
      return { rows: [] };
    }
  };
  const store = createPostgresLegacyDataAuditStore({
    query: client.query,
    withClient: async (run) => run(client)
  });

  const result = await store.applyLegacyJobStateBackfill({
    jobsToUpsert: [{ id: "job1", type: "ingest-materials", status: "queued" }],
    clearLegacyJobs: true
  });

  assert.equal(statements[0], "BEGIN");
  assert.equal(statements.at(-1), "COMMIT");
  assert.equal(result.jobsInserted, 1);
});

test("legacy job bundle trusts the authoritative row id instead of stale data identity", async () => {
  const store = createPostgresLegacyDataAuditStore({
    query: async (sql) => {
      if (/FROM wiki_app_state/.test(sql)) return { rows: [{ value: [] }] };
      if (/FROM wiki_jobs/.test(sql)) return { rows: [{ id: "authoritative", data: { id: "stale", status: "completed" } }] };
      return { rows: [] };
    }
  });

  const bundle = await store.readLegacyJobStateBundle();
  assert.equal(bundle.jobs[0].id, "authoritative");
});

test("legacy data audit store finds person and company candidates by type", async () => {
  const calls = [];
  const store = createPostgresLegacyDataAuditStore({
    query: async (sql, params) => {
      calls.push({ sql, params });
      return { rows: [{ id: "entry1" }] };
    }
  });

  assert.deepEqual(await store.findPersonDerivedCandidates({ limit: 1 }), ["entry1"]);
  assert.deepEqual(await store.findCompanyProfileCandidates({ limit: 1 }), ["entry1"]);
  assert.equal(calls[0].params[0], "人物");
  assert.equal(calls[1].params[0], "公司");
});

test("legacy data audit store batches company profiles and groups forward and reverse sources", async () => {
  const entries = [
    { id: "company_1", title: "甲公司", sourceIds: ["source_forward"] },
    { id: "company_2", title: "乙公司", sourceIds: [] }
  ];
  const sources = [
    { id: "source_forward", usedBy: [] },
    { id: "source_reverse", usedBy: ["company_2"] }
  ];
  const calls = [];
  const store = createPostgresLegacyDataAuditStore({
    query: async (sql, params) => {
      calls.push({ sql, params });
      if (/FROM wiki_entries/.test(sql)) {
        return { rows: entries.map((data) => ({ id: data.id, data })) };
      }
      if (/FROM wiki_sources_core/.test(sql)) {
        return { rows: sources.map((data) => ({ id: data.id, data })) };
      }
      return { rows: [] };
    }
  });

  const bundles = await store.readCompanyProfileAuditBundles(["company_1", "company_2"]);

  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].params, [
    ["company_1", "company_2"],
    ["source_forward"]
  ]);
  assert.deepEqual(bundles.get("company_1").sources.map((item) => item.id), ["source_forward"]);
  assert.deepEqual(bundles.get("company_2").sources.map((item) => item.id), ["source_reverse"]);
  assert.deepEqual(bundles.get("company_1").reverseSourceIds, []);
  assert.deepEqual(bundles.get("company_2").reverseSourceIds, ["source_reverse"]);
});
