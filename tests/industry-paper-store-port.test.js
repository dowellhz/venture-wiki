const test = require("node:test");
const assert = require("node:assert/strict");
const { createPaperStorePort } = require("../industry-paper/paper-store-port.js");
const { createEntryDraftStorePort } = require("../entry/entry-draft-store-port.js");
const { createEntryPublishPort } = require("../entry/entry-publish-port.js");

test("paper store port exposes only paper persistence methods", async () => {
  const calls = [];
  const port = createPaperStorePort({
    upsertPaper: async (paper) => calls.push(["paper", paper.id]),
    readPaperById: async (id) => ({ id }),
    upsertPaperSource: async (source) => calls.push(["source", source.id]),
    listPaperSources: async (paperId) => [{ paperId }],
    findReusablePaperSourceByUrl: async (url) => ({ url })
  });

  await port.upsertPaper({ id: "paper_1" });
  await port.upsertPaperSource({ id: "source_1" });
  assert.deepEqual(calls, [["paper", "paper_1"], ["source", "source_1"]]);
  assert.deepEqual(Object.keys(port).sort(), [
    "findReusablePaperSourceByUrl",
    "listPaperSources",
    "readPaperById",
    "upsertPaper",
    "upsertPaperSource"
  ]);
});

test("entry draft store port prefers atomic ingest commit", async () => {
  const calls = [];
  const port = createEntryDraftStorePort({
    commitIngestResultState: async ({ source, draft }) => {
      calls.push(["commit", source.id, draft.id]);
      return { ok: true };
    },
    writeSourceRecord: async () => calls.push(["source"]),
    writeDraftRecord: async () => calls.push(["draft"])
  });

  const result = await port.writePaperAnalysisDraft({
    source: { id: "source_1" },
    draft: { id: "draft_1" },
    pipelineItem: { id: "pipe_1" }
  });

  assert.equal(result.ok, true);
  assert.deepEqual(calls, [["commit", "source_1", "draft_1"]]);
});

test("entry publish port converts approveDraft to paper publish contract", async () => {
  const payloads = [];
  const port = createEntryPublishPort({
    approveDraft: async (payload) => {
      payloads.push(payload);
      return { ok: true, entryId: "entry_1" };
    }
  });

  const result = await port.publishPaperAnalysisDraft({
    paper: { data: { submitter: "alice" } },
    draft: { id: "draft_1" }
  });

  assert.equal(result.ok, true);
  assert.equal(result.status, "published");
  assert.equal(result.entryId, "entry_1");
  assert.equal(payloads[0].qualityProfile, "paper_analysis");
});

test("entry publish port auto approves eligible prospectus drafts without bypassing its gate", async () => {
  const payloads = [];
  const port = createEntryPublishPort({
    approveDraft: async (payload) => {
      payloads.push(payload);
      return { ok: true, entryId: "entry_prospectus_1" };
    }
  });

  const result = await port.publishProspectusAnalysisDraft({
    prospectus: { data: { submitter: "alice" } },
    draft: { id: "draft_prospectus_1" },
    reviewDisposition: { status: "warning", approvalBlocked: false }
  });

  assert.equal(result.ok, true);
  assert.equal(result.status, "published");
  assert.equal(result.entryId, "entry_prospectus_1");
  assert.equal(payloads[0].autoApproved, true);
  assert.equal(payloads[0].bypassQualityGate, false);
  assert.equal(payloads[0].qualityProfile, "prospectus_publish");
});

test("entry publish port does not call approval for blocked prospectus drafts", async () => {
  let calls = 0;
  const port = createEntryPublishPort({ approveDraft: async () => { calls += 1; return { ok: true }; } });

  const result = await port.publishProspectusAnalysisDraft({
    prospectus: {},
    draft: { id: "draft_blocked" },
    reviewDisposition: { status: "approval_blocked", approvalBlocked: true }
  });

  assert.equal(result.ok, true);
  assert.equal(result.status, "draft");
  assert.equal(calls, 0);
});

test("entry publish port publishes eligible industry research through its quality profile", async () => {
  const payloads = [];
  const port = createEntryPublishPort({
    approveDraft: async (payload) => {
      payloads.push(payload);
      return { ok: true, entryId: "entry_industry_1" };
    }
  });

  const result = await port.publishIndustryResearchDraft({
    draftId: "draft_industry_1",
    reviewer: "自动复审"
  });

  assert.equal(result.entryId, "entry_industry_1");
  assert.equal(payloads[0].qualityProfile, "industry_publish");
  assert.equal(payloads[0].bypassQualityGate, false);
  assert.equal(payloads[0].versionSource, "industry_research_draft_reaudit");
});
