"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  COMPANY_PROFILE_SCHEMA_VERSION,
  buildCompanyProfileV2
} = require("../shared-company/company-profile-model.js");

test("company profile v2 normalizes shared fields and preserves evidence lineage", () => {
  const record = {
    title: "示例科技",
    type: "公司",
    companyAliases: ["Example Tech"],
    aliases: "示例公司、Example Tech",
    companyIntroData: {
      basicInfo: {
        公司名称: "示例科技",
        CEO: "李明",
        所属行业: "企业软件",
        "官网 / 产品链接": "https://www.example.com"
      },
      positioning: { content: "企业知识管理基础设施提供商。" },
      products: { content: "提供知识库和检索产品。" },
      businessModel: { content: "按席位订阅收费。" },
      progress: {
        mainBusiness: "已服务 100 家企业。",
        financialMetrics: "未披露收入。"
      }
    },
    sections: {
      公司简介: "示例科技为企业提供知识管理软件。",
      核心业务: "企业知识管理软件。",
      技术与产品壁垒: "专有评测数据持续反馈检索排序模型，形成数据闭环。",
      竞争格局与差异化: "直接竞品提供公有云服务，公司差异在私有化部署与审计能力。",
      风险与问题: "收入数据尚未公开。"
    },
    fieldEvidence: [{
      fieldKey: "sections.公司定位",
      fieldLabel: "公司定位",
      status: "verified",
      confidence: 0.88,
      sources: [{
        sourceId: "source-1",
        evidenceId: "evidence-1",
        sourceTitle: "官网",
        sourcePath: "https://www.example.com/about",
        sourceTrust: "official",
        quote: "企业知识管理基础设施提供商",
        claim: "企业知识管理基础设施提供商。",
        claimPath: "sections.公司定位"
      }]
    }],
    verificationIssues: ["客户数量仅有单一来源。"]
  };

  const profile = buildCompanyProfileV2(record, {
    generatedAt: "2026-07-25T00:00:00.000Z"
  });

  assert.equal(profile.schemaVersion, COMPANY_PROFILE_SCHEMA_VERSION);
  assert.equal(profile.identity.canonicalName, "示例科技");
  assert.deepEqual(profile.identity.aliases, ["Example Tech", "示例公司"]);
  assert.equal(profile.identity.domain, "example.com");
  assert.equal(profile.business.positioning.status, "verified");
  assert.equal(profile.business.positioning.sourceRefs[0].sourceId, "source-1");
  assert.equal(profile.business.positioning.sourceRefs[0].evidenceId, "evidence-1");
  assert.equal(profile.business.positioning.sourceRefs[0].sourcePath, "https://www.example.com/about");
  assert.equal(profile.business.technologyProductMoat.value, "专有评测数据持续反馈检索排序模型，形成数据闭环。");
  assert.equal(profile.assessment.competitionDifferentiation.value, "直接竞品提供公有云服务，公司差异在私有化部署与审计能力。");
  assert.match(profile.business.progress.value, /主营业务进展：已服务 100 家企业/);
  assert.doesNotMatch(profile.business.progress.value, /未披露收入/);
  assert.deepEqual(profile.qualityWarnings.map((item) => item.message), ["客户数量仅有单一来源。"]);
});

test("company profile migrates legacy competitor content into the domestic competition field", () => {
  const profile = buildCompanyProfileV2({
    title: "旧版公司",
    type: "公司",
    sections: {
      竞争对手: "旧版材料点名甲公司为直接竞品。"
    }
  });

  assert.equal(
    profile.assessment.competitionDifferentiation.value,
    "旧版材料点名甲公司为直接竞品。"
  );
});

test("company profile source revision ignores generation time but changes with source content", () => {
  const base = {
    title: "示例科技",
    type: "公司",
    sections: { 公司简介: "第一版公司简介。" }
  };
  const first = buildCompanyProfileV2(base, { generatedAt: "2026-07-25T00:00:00.000Z" });
  const same = buildCompanyProfileV2(base, { generatedAt: "2026-07-26T00:00:00.000Z" });
  const changed = buildCompanyProfileV2({
    ...base,
    sections: { 公司简介: "第二版公司简介。" }
  }, { generatedAt: "2026-07-26T00:00:00.000Z" });

  assert.equal(first.sourceRevision, same.sourceRevision);
  assert.notEqual(first.sourceRevision, changed.sourceRevision);
});
