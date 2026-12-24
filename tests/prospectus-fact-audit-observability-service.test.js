"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  classifyAuditLaneIssue,
  createProspectusFactAuditObservability
} = require("../industry-prospectus/prospectus-fact-audit-observability-service.js");

test("prospectus fact audit observability records searchable dispositions", async () => {
  const events = [];
  const service = createProspectusFactAuditObservability({
    appendAuditEvent: async (type, detail) => events.push({ type, detail })
  });
  const common = {
    context: { jobId: "job_1" },
    metadata: { companyName: "示例公司" },
    method: "structured_json_multi_lane"
  };

  await service.recordProtocolIssue({
    ...common,
    lane: { key: "technology_governance", label: "技术、人物与治理" }
  });
  await service.recordFindings({
    ...common,
    audit: {
      findings: [{
        code: "valuation_math",
        severity: "high",
        category: "valuation",
        problem: "估值倍数无法复算"
      }]
    }
  });
  await service.recordBlocked({ ...common, error: "模型不可用" });

  assert.deepEqual(events.map((event) => event.type), [
    "prospectus.fact_audit.protocol_issue",
    "prospectus.fact_audit.finding",
    "prospectus.fact_audit.blocked"
  ]);
  assert.equal(events[0].detail.jobId, "job_1");
  assert.equal(events[1].detail.finalDisposition, "blocking");
  assert.equal(events[2].detail.finalDisposition, "retained_draft_for_retry");
});

test("prospectus fact audit observability classifies lane failures and never blocks work on ledger failure", async () => {
  const service = createProspectusFactAuditObservability({
    appendAuditEvent: async () => { throw new Error("ledger unavailable"); }
  });

  assert.equal(classifyAuditLaneIssue(new Error("返回了范围外 finding")), "out_of_scope_finding");
  assert.equal(classifyAuditLaneIssue(new Error("未返回合法 JSON")), "structured_json_unavailable");
  assert.equal(classifyAuditLaneIssue(new Error("unknown")), "audit_lane_failure");
  await assert.doesNotReject(service.recordLaneIssue({ error: new Error("unknown") }));
});
