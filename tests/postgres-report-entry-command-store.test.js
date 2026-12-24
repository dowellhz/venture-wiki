"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createPostgresReportEntryCommandStore
} = require("../storage/postgres/reporting/postgres-report-entry-command-store.js");

test("markdown report repair versions, writes, audits and emits one event atomically", async () => {
  const calls = [];
  const entry = reportEntry({ entryRevision: 5, companyIntro: "before" });
  const nextEntry = reportEntry({ companyIntro: "after", updatedAt: "2026-10-05T10:00:00.000Z" });
  const store = createStore({
    revision: 5,
    calls,
    prepareEntryForStorage: async (value) => ({
      entry: { ...value, companyIntro: "" },
      industryReport: { id: value.id, body: value.companyIntro }
    })
  });

  const result = await store.commitMarkdownReportLayoutRepair({ entry, nextEntry });

  assert.equal(result.ok, true);
  assert.equal(result.versionId, "version_6");
  assert.equal(calls.filter(([kind]) => kind === "entry").length, 1);
  assert.deepEqual(calls.find(([kind]) => kind === "report")[1], {
    id: "report_1",
    body: "after"
  });
  assert.equal(calls.find(([kind]) => kind === "event")[1].eventType, "entry.updated.v1");
  assert.equal(calls.find(([kind]) => kind === "audit")[1].type, "industry.report.markdown_layout_repaired");
  assert.deepEqual(calls.filter(([kind]) => ["BEGIN", "COMMIT", "ROLLBACK"].includes(kind)).map(([kind]) => kind), ["BEGIN", "COMMIT"]);
});

test("markdown report repair rejects a stale revision before side effects", async () => {
  const calls = [];
  const store = createStore({ revision: 8, calls });

  const result = await store.commitMarkdownReportLayoutRepair({
    entry: reportEntry({ entryRevision: 7 }),
    nextEntry: reportEntry({ companyIntro: "after" })
  });

  assert.equal(result.ok, false);
  assert.equal(result.code, "ENTRY_REVISION_CONFLICT");
  assert.equal(result.staleWriteRejected, true);
  assert.equal(calls.some(([kind]) => ["version", "entry", "report", "event", "audit"].includes(kind)), false);
  assert.deepEqual(calls.filter(([kind]) => ["BEGIN", "COMMIT", "ROLLBACK"].includes(kind)).map(([kind]) => kind), ["BEGIN", "ROLLBACK"]);
});

test("industry report reference repair uses the Entry owner, audit and outbox atomically", async () => {
  const calls = [];
  const store = createStore({ revision: 4, calls, entryData: reportEntry() });

  const result = await store.commitIndustryReportReferenceRepair({
    entryId: "report_1",
    reportId: "industry_report_report_1",
    ref: "objects/entries/report_1/companyIntro.md",
    bytes: 128,
    preview: "preview"
  });

  assert.equal(result.ok, true);
  assert.equal(result.revision, 5);
  assert.equal(calls.find(([kind]) => kind === "report-reference")[1].ref, "objects/entries/report_1/companyIntro.md");
  assert.equal(calls.find(([kind]) => kind === "entry")[1].companyIntroBytes, 128);
  assert.equal(calls.find(([kind]) => kind === "event")[1].eventType, "entry.updated.v1");
  assert.equal(calls.find(([kind]) => kind === "audit")[1].type, "industry.report.reference_repaired");
  assert.deepEqual(calls.filter(([kind]) => ["BEGIN", "COMMIT", "ROLLBACK"].includes(kind)).map(([kind]) => kind), ["BEGIN", "COMMIT"]);
});

test("industry report reference repair rolls back when its report target is missing", async () => {
  const calls = [];
  const store = createStore({ revision: 4, calls, entryData: reportEntry(), reportReferenceRows: 0 });

  const result = await store.commitIndustryReportReferenceRepair({
    entryId: "report_1",
    reportId: "industry_report_report_1",
    ref: "objects/entries/report_1/companyIntro.md",
    bytes: 1,
    preview: "x"
  });

  assert.equal(result.ok, false);
  assert.equal(result.code, "INDUSTRY_REPORT_REFERENCE_TARGET_NOT_FOUND");
  assert.equal(calls.some(([kind]) => ["entry", "event", "audit"].includes(kind)), false);
  assert.deepEqual(calls.filter(([kind]) => ["BEGIN", "COMMIT", "ROLLBACK"].includes(kind)).map(([kind]) => kind), ["BEGIN", "ROLLBACK"]);
});

test("weekly financing publication retains the visible draft before atomic approval", async () => {
  const calls = [];
  const store = createPostgresReportEntryCommandStore({
    writeDraftRecord: async (draft) => {
      calls.push(["draft", draft.id]);
      return { ok: true };
    },
    commitApprovedDraft: async (payload) => {
      calls.push(["publish", payload.draftId, payload.entry.id]);
      return { ok: true, entryRevision: 9 };
    }
  });

  const result = await store.commitWeeklyFinancingBriefPublication({
    draft: { id: "draft_weekly_1" },
    entry: { id: "weekly_1", type: "速递" },
    publicationEvent: { actor: "test" }
  });

  assert.equal(result.ok, true);
  assert.equal(result.entryRevision, 9);
  assert.deepEqual(calls, [
    ["draft", "draft_weekly_1"],
    ["publish", "draft_weekly_1", "weekly_1"]
  ]);
});

test("weekly financing publication preserves the draft when approval fails", async () => {
  const store = createPostgresReportEntryCommandStore({
    writeDraftRecord: async () => ({ ok: true }),
    commitApprovedDraft: async () => ({ ok: false, error: "quality conflict" })
  });

  const result = await store.commitWeeklyFinancingBriefPublication({
    draft: { id: "draft_weekly_1" },
    entry: { id: "weekly_1", type: "速递" }
  });

  assert.equal(result.ok, false);
  assert.equal(result.draftRetained, true);
  assert.equal(result.draftId, "draft_weekly_1");
});

function createStore({
  revision,
  calls,
  entryData = null,
  reportReferenceRows = 1,
  prepareEntryForStorage = async (entry) => ({ entry })
}) {
  const client = {
    query: async (sql) => {
      const operation = String(sql).trim().split(/\s+/)[0];
      if (["BEGIN", "COMMIT", "ROLLBACK"].includes(operation)) calls.push([operation]);
      if (sql.includes("SELECT revision")) return { rows: [{ revision }] };
      if (sql.includes("SELECT data")) return { rows: entryData ? [{ data: entryData }] : [] };
      return { rows: [] };
    }
  };
  return createPostgresReportEntryCommandStore({
    withClient: async (run) => run(client),
    prepareEntryForStorage,
    recordEntryVersionWithClient: async (_tx, payload) => {
      calls.push(["version", payload]);
      return { ok: true, id: "version_6", versionNo: 6 };
    },
    upsertEntryWithClient: async (_tx, value) => {
      calls.push(["entry", value]);
      return revision + 1;
    },
    upsertIndustryReportWithClient: async (_tx, value) => calls.push(["report", value]),
    updateIndustryReportReferenceWithClient: async (_tx, value) => {
      calls.push(["report-reference", value]);
      return reportReferenceRows;
    },
    appendOutboxEventWithClient: async (_tx, value) => calls.push(["event", value]),
    appendAuditEventWithClient: async (_tx, value) => calls.push(["audit", value])
  });
}

function reportEntry(patch = {}) {
  return {
    id: "report_1",
    title: "报告",
    type: "行业",
    renderMode: "markdown",
    companyIntro: "before",
    sourceIds: [],
    ...patch
  };
}
