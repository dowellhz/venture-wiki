"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createUsCompanyUpdateService } = require("../us-company/update-service.js");
const {
  getCompanyDirectoryClassificationSignature,
  getCompanyDirectoryTaxonomySignature
} = require("../shared/company-investment-category-matcher.js");

test("US company update reclassifies when primary business evidence changes", async () => {
  const writes = [];
  const audits = [];
  let classifyCalls = 0;
  const current = { id: "blue_origin", title: "Blue Origin", status: "已发布", summary: "旧简介", sourceIds: ["source_1"] };
  const service = createUsCompanyUpdateService({
    now: () => "2026-07-14T00:00:00.000Z",
    store: {
      readUsCompanyById: async () => current,
      upsertUsCompanyRecord: async (company) => (writes.push(company), { ok: true }),
      replaceUsCompanyFundingBundle: async () => ({ ok: true }),
      recordUsCompanyVersion: async () => ({ ok: true })
    },
    detailService: { readDetail: async () => ({ ok: true, entry: current }) },
    classifyCompanyDirectory: async (company, taxonomy) => {
      classifyCalls += 1;
      return {
        method: "ai",
        model: "test-model",
        classifiedAt: "2026-07-14T00:00:00.000Z",
        sourceSignature: getCompanyDirectoryClassificationSignature(company),
        taxonomySignature: getCompanyDirectoryTaxonomySignature(taxonomy),
        categories: [{ level1: "航空航天与低空经济", level2: "商业航天", confidence: 0.98, reason: "主营火箭" }]
      };
    },
    appendAuditEvent: async (type, detail) => audits.push({ type, detail })
  });

  const result = await service.update({
    companyId: "blue_origin",
    patch: { summary: "开发可重复使用火箭和航天器" },
    actor: "tester"
  });

  assert.equal(result.ok, true);
  assert.equal(classifyCalls, 1);
  assert.equal(writes[0].directoryCategoryClassification.categories[0].level1, "航空航天与低空经济");
  assert.deepEqual(writes[0].directoryCategoryClassification.evidenceSourceIds, ["source_1"]);
  assert.equal(audits[0].type, "us_company.update");
});

test("US company update does not reclassify financing-only changes", async () => {
  let classifyCalls = 0;
  const current = { id: "company_1", title: "Company", status: "已发布", summary: "主营企业软件" };
  const service = createUsCompanyUpdateService({
    store: {
      readUsCompanyById: async () => current,
      upsertUsCompanyRecord: async () => ({ ok: true })
    },
    detailService: { readDetail: async () => ({ ok: true, entry: current }) },
    classifyCompanyDirectory: async () => {
      classifyCalls += 1;
      return null;
    }
  });

  const result = await service.update({
    companyId: "company_1",
    patch: { fundingEvents: [{ round: "A轮", amount: "$5M" }] }
  });

  assert.equal(result.ok, true);
  assert.equal(classifyCalls, 0);
});
