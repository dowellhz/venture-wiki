"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createMeetingPrepPersonClaimAuditService
} = require("../meeting-prep/meeting-prep-person-claim-audit-service.js");
const {
  AuditPersonClaimsStep
} = require("../meeting-prep/meeting-prep-person-claim-audit-step.js");

test("person claim audit service supplies report, evidence and source excerpts to the model", async () => {
  let input;
  const service = createMeetingPrepPersonClaimAuditService({
    modelService: {
      auditPersonClaims: async (value) => {
        input = value;
        return {
          available: true,
          claims: [{
            personName: "余沛源",
            text: "UCLA 博士履历有官方来源支持",
            status: "supported",
            sourceUrls: ["https://sustech.edu.cn/profile"]
          }]
        };
      }
    }
  });
  const brief = {
    researchReportMarkdown: "报告正文",
    personEvidence: { people: [{ name: "余沛源" }] }
  };
  const result = await service.audit(brief, {
    request: { companyName: "三项纪元" },
    resourceBundle: {
      resources: [{
        url: "https://sustech.edu.cn/profile",
        excerpt: "2017年获 UCLA 博士"
      }]
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.claims[0].status, "supported");
  assert.equal(input.currentBrief, brief);
  assert.match(input.sources[0].excerpt, /UCLA/);
});

test("person claim audit step retains an unavailable audit for the quality gate", async () => {
  const step = new AuditPersonClaimsStep({
    personClaimAuditor: {
      audit: async () => ({ ok: false, error: "model timeout" })
    }
  });
  const result = await step.process({
    brief: {
      personEvidence: { people: [{ name: "余沛源" }] }
    }
  });

  assert.equal(result.brief.personClaimAudit.attempted, true);
  assert.equal(result.brief.personClaimAudit.available, false);
  assert.equal(result.brief.personClaimAudit.error, "model timeout");
});

test("person claim audit service fails closed when unavailable or the model throws", async () => {
  const unavailable = createMeetingPrepPersonClaimAuditService();
  assert.equal((await unavailable.audit()).ok, false);

  const failing = createMeetingPrepPersonClaimAuditService({
    modelService: {
      auditPersonClaims: async () => {
        throw new Error("audit unavailable");
      }
    }
  });
  const result = await failing.audit({}, {});
  assert.equal(result.ok, false);
  assert.match(String(result.error), /audit unavailable/);
});

test("person claim audit service preserves unavailable response and evidence source fallback", async () => {
  let input;
  const service = createMeetingPrepPersonClaimAuditService({
    modelService: {
      auditPersonClaims: async (value) => {
        input = value;
        return { available: false };
      }
    }
  });
  const result = await service.audit({
    personEvidence: { people: [{ name: "张三" }] }
  }, {
    evidence: { sources: [{ url: "https://example.com/source" }] }
  });

  assert.equal(result.ok, true);
  assert.equal(result.available, false);
  assert.deepEqual(result.claims, []);
  assert.equal(input.sources[0].url, "https://example.com/source");
});

test("person claim audit step skips reports without people and emits progress on success", async () => {
  let auditCalls = 0;
  const events = [];
  const step = new AuditPersonClaimsStep({
    personClaimAuditor: {
      audit: async () => {
        auditCalls += 1;
        return { ok: true, available: true };
      }
    }
  });
  const untouched = { brief: {} };
  assert.equal(await step.process(untouched), untouched);
  assert.equal(auditCalls, 0);

  const result = await step.process({
    brief: {
      personEvidence: { people: [{ name: "张三" }] }
    },
    onProgress: (event) => events.push(event)
  });
  assert.equal(auditCalls, 1);
  assert.equal(result.brief.personClaimAudit.available, true);
  assert.deepEqual(result.brief.personClaimAudit.claims, []);
  assert.deepEqual(events.map((event) => event.status), ["running", "completed"]);
});
