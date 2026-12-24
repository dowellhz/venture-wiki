"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createFinancingAutoIngestNameGuardService
} = require("../radar-company/financing-auto-ingest-name-guard-service.js");

test("name guard archives an invalid financing headline used as company name", async () => {
  let persisted;
  const audits = [];
  const service = createFinancingAutoIngestNameGuardService({
    persistCandidate: async (candidate, patch) => {
      persisted = { candidates: [{ ...candidate, ...patch }] };
      return persisted.candidates[0];
    },
    appendAuditEvent: async (event) => audits.push(event),
    now: () => new Date("2026-07-18T08:00:00.000Z")
  });

  const next = await service.archiveInvalidCandidateNames({
    financingRadar: {
      candidates: [{
        companyName: "星凡智能完成新一轮超3亿",
        sourceTitle: "星凡智能完成新一轮超3亿融资",
        sourceText: "近日，该公司完成新一轮融资。"
      }]
    }
  });

  const [candidate] = next.financingRadar.candidates;
  assert.equal(candidate.status, "已归档");
  assert.equal(candidate.archiveReason, "invalid-financing-candidate-company-name");
  assert.equal(candidate.workflow.stage, "archived");
  assert.equal(persisted.candidates[0].autoIngestStatus, "failed");
  assert.deepEqual(audits, ["financing.radar.auto_ingest.invalid_candidate_name"]);
});

test("name guard only persists changed candidates and never reports a rejected archive as completed", async () => {
  const valid = { companyName: "示例科技", sourceTitle: "示例科技完成融资" };
  const invalid = { companyName: "星凡智能完成新一轮超3亿", sourceTitle: "星凡智能完成新一轮超3亿融资" };
  const writes = [];
  const audits = [];
  const service = createFinancingAutoIngestNameGuardService({
    persistCandidate: async (expected, patch) => {
      writes.push({ expected, patch });
      throw Object.assign(new Error("published concurrently"), { code: "RADAR_CANDIDATE_WRITE_CONFLICT" });
    },
    writeRadarState: async () => assert.fail("must not overwrite the collection"),
    appendAuditEvent: async event => audits.push(event)
  });
  await assert.rejects(service.archiveInvalidCandidateNames({ financingRadar: { candidates: [valid, invalid] } }), {
    code: "RADAR_CANDIDATE_WRITE_CONFLICT"
  });
  assert.equal(writes.length, 1);
  assert.equal(writes[0].expected, invalid);
  assert.equal(writes[0].patch.status, "已归档");
  assert.deepEqual(audits, []);
  assert.equal(invalid.status, undefined);
});
