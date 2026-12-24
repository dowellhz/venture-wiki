"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createCompanyProfileLineageRepairService
} = require("../company/company-profile-lineage-repair-service.js");
const {
  createCompanyEntryAutoRemediationService
} = require("../entry/company-entry-auto-remediation-service.js");

test("lineage repair attaches existing exact citations without regenerating body", async () => {
  const entry = {
    id: "company_1",
    type: "公司",
    sections: { CEO: "张三", 公司简介: "正文保持不变" },
    citations: {
      c1: { target: "sections.CEO", sourceId: "source_1", url: "https://example.com/ceo" }
    },
    companyProfile: {
      leadership: {
        ceo: { value: "张三", status: "weak", sourceRefs: [] },
        founders: { value: "", status: "missing", sourceRefs: [] }
      }
    }
  };
  const writes = [];
  const lineageService = createCompanyProfileLineageRepairService({
    readEntry: async () => entry,
    updateCompanyProfileLineage: async (...args) => {
      writes.push(args);
      return { ok: true };
    }
  });
  let regenerations = 0;
  const remediationService = createCompanyEntryAutoRemediationService({
    entryWorkflowService: {
      regenerateEntryDraft: async () => { regenerations += 1; return { ok: true }; }
    },
    deferEntryRemediation: async () => ({ ok: true }),
    completeEntryRemediation: async () => ({ ok: true }),
    companyProfileLineageRepairService: lineageService,
    readEntry: async () => entry
  });

  const result = await remediationService.remediateEntry({
    entryId: "company_1",
    remediationPlan: {
      planId: "lineage_plan_1",
      intent: "evidence_lineage_backfill",
      targetFields: ["leadership.ceo"]
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.bodyRegenerated, false);
  assert.equal(regenerations, 0);
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0][1].companyProfile.leadership.ceo.sourceRefs, [{
    sourceId: "source_1",
    url: "https://example.com/ceo"
  }]);
  assert.equal(entry.sections.公司简介, "正文保持不变");
});
