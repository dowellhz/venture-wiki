const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createFinancingDraftProvenanceService,
  resolveProvenance
} = require("../radar-company/financing-draft-provenance-service.js");

test("financing draft provenance backfills a legacy draft linked by a completed radar job", async () => {
  const writes = [];
  const audits = [];
  const service = createFinancingDraftProvenanceService({
    readSourcesByIds: async () => [],
    writeDraftRecord: async (draft) => {
      writes.push(draft);
      return { ok: true, draftId: draft.id };
    },
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    now: () => "2026-07-31T15:00:00.000Z"
  });
  const draft = legacyDraft();
  const result = await service.verifyAndBackfill({
    candidate: candidate(),
    draft,
    job: completedRadarJob(draft.id)
  });

  assert.equal(result.ok, true);
  assert.equal(result.draft.qualityProfile, "financing_radar");
  assert.equal(result.draft.financingRadarProvenance.method, "completed-radar-job");
  assert.equal(writes.length, 1);
  assert.equal(audits[0].type, "financing.radar.draft_provenance.backfilled");
});

test("financing draft provenance accepts an exact candidate source link for cleaned-up jobs", async () => {
  const draft = legacyDraft();
  const result = await resolveProvenance({
    candidate: candidate(),
    draft,
    job: null,
    readSourcesByIds: async () => [{
      id: "source_1",
      title: "光信科技 融资雷达 2026-07-28",
      path: "https://example.com/funding ; https://company.example/"
    }]
  });

  assert.deepEqual(result, {
    confirmed: true,
    method: "radar-source-link",
    sourceIds: ["source_1"]
  });
});

test("financing draft provenance rejects a same-title manual draft without radar evidence", async () => {
  const service = createFinancingDraftProvenanceService({
    readSourcesByIds: async () => [{
      id: "source_1",
      title: "光信科技 官网",
      path: "https://company.example/"
    }],
    writeDraftRecord: async () => assert.fail("unverified draft must not be written")
  });

  const result = await service.verifyAndBackfill({
    candidate: candidate(),
    draft: legacyDraft(),
    job: null
  });

  assert.equal(result.ok, false);
  assert.match(result.error, /无法确认/);
});

test("financing draft provenance requires the exact candidate URL even for radar-titled sources", async () => {
  const result = await resolveProvenance({
    candidate: candidate(),
    draft: legacyDraft(),
    readSourcesByIds: async () => [{
      id: "source_1",
      title: "光信科技 融资雷达 2026-07-28",
      path: "https://example.com/other-funding"
    }]
  });

  assert.equal(result.confirmed, false);
});

function candidate() {
  return {
    id: "candidate_1",
    companyName: "光信科技",
    sourceUrl: "https://example.com/funding"
  };
}

function legacyDraft() {
  return {
    id: "draft_1",
    title: "光信科技",
    type: "公司",
    status: "blocked",
    sourceIds: ["source_1"]
  };
}

function completedRadarJob(draftId) {
  return {
    id: "job_financing_radar_1",
    status: "completed",
    payload: { companyName: "光信科技", channel: "融资雷达" },
    result: { ok: true, autoApproved: false, draftId }
  };
}
