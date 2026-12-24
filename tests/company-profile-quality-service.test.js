"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  collectProfileFields,
  evaluateCompanyProfileQuality,
  findDuplicateCompanySections
} = require("../shared-company/company-profile-quality-service.js");

test("company profile quality emits non-blocking warnings and field remediation intents", () => {
  const result = evaluateCompanyProfileQuality({
    identity: { domain: "" },
    leadership: {
      ceo: {
        value: "Alice",
        status: "weak",
        confidence: 0.15,
        sourceRefs: []
      }
    },
    business: {
      positioning: {
        value: "企业软件平台",
        status: "verified",
        confidence: 0.9,
        sourceRefs: [{ sourceId: "source-1" }]
      }
    },
    qualityWarnings: [{
      code: "existing_warning",
      severity: "warning",
      message: "保留既有核验提示。"
    }]
  }, {
    公司定位: "企业软件平台"
  });

  assert.equal(result.blocking, false);
  assert.ok(result.warnings.some((warning) => warning.code === "existing_warning"));
  assert.ok(result.warnings.some((warning) => warning.code === "missing_identity_domain"));
  assert.ok(result.warnings.some((warning) => warning.code === "missing_core_sections"));
  assert.ok(result.warnings.some((warning) => warning.code === "weak_field_evidence"));
  assert.ok(result.remediationIntents.every((intent) => intent.blocking === false));
  assert.ok(result.remediationIntents.find((intent) => intent.code === "supplement_field_evidence").targetFields.includes("leadership.ceo"));
  const missingIntent = result.remediationIntents.find((intent) => intent.code === "supplement_core_sections");
  assert.ok(missingIntent.targetFields.includes("sections.技术与产品壁垒"));
  assert.ok(missingIntent.targetFields.includes("sections.竞争格局与差异化"));
  assert.equal(missingIntent.blocking, false);
});

test("company profile quality targets only the semantic duplicate instead of shrinking the full entry", () => {
  const repeated = "公司持续推进细胞药物临床研究，并与多家医院开展合作。".repeat(8);
  const sections = {
    公司简介: "测试公司是一家细胞治疗企业。",
    公司定位: "面向医院提供细胞治疗技术。",
    核心业务: "研发细胞药物和临床转化平台。",
    产品与服务: "提供细胞储存与细胞制剂服务。",
    经营进展: repeated,
    商业模式: "通过细胞储存服务和技术合作获得收入。",
    本轮融资: "A+轮融资",
    融资历史: "A+轮融资",
    财务与经营数据: "合作医院超过100家。",
    风险与问题: "临床研发周期较长。",
    观点: repeated
  };

  const result = evaluateCompanyProfileQuality({
    identity: { domain: "example.com" }
  }, sections);
  const warning = result.warnings.find((item) => item.code === "duplicate_profile_sections");
  const intent = result.remediationIntents.find((item) => item.code === "separate_duplicate_sections");

  assert.deepEqual(findDuplicateCompanySections(sections), [["经营进展", "观点"]]);
  assert.match(warning.message, /经营进展 \/ 观点/);
  assert.deepEqual(intent.targetFields, ["sections.观点"]);
  assert.equal(intent.blocking, false);
});

test("company profile quality detects a product list copied into a longer progress section", () => {
  const products = [
    "BrainTree AI脑灵析脑疾病风险智能筛查评估系统已形成便携式、推车式和头环式三种硬件形态。",
    "BrainTree AI脑灵析数字化康复干预系统提供居家认知训练和情绪矫正疏导训练。",
    "个性化QEEG智能神经调控系统基于用户EEG数据制定个体化靶向调控方案。"
  ].join("");
  const sections = {
    产品与服务: products,
    经营进展: `${products} 2026年，公司启动欧盟CE认证并完成首批医院试用。`
  };

  assert.deepEqual(findDuplicateCompanySections(sections), [["产品与服务", "经营进展"]]);
});

test("company profile quality keeps related but responsibility-specific sections separate", () => {
  const sections = {
    核心业务: "公司围绕脑电信号采集、算法分析、医疗评估与康复干预形成软硬件一体化能力链，主要面向医院和居家健康管理场景。",
    产品与服务: "BrainTree AI脑灵析筛查评估系统提供便携式、推车式和头环式设备；数字化康复系统提供居家认知训练和情绪疏导。",
    经营进展: "2026年3月，公司完成筛查系统首批医院试用；2026年6月，数字化康复系统启动欧盟CE认证。"
  };

  assert.deepEqual(findDuplicateCompanySections(sections), []);
});

test("company profile quality sends precise third-party claims to targeted verification", () => {
  const result = evaluateCompanyProfileQuality({
    identity: { domain: "example.test" },
    business: {
      products: {
        value: "传感器量程覆盖0-100 bar，精度±0.25%，并通过ISO/IEC 17025认证。",
        status: "weak",
        confidence: 0.58,
        sourceRefs: [{
          sourceId: "source-1",
          sourceTrust: "media_database",
          url: "https://www.innohere.com/product"
        }]
      }
    }
  }, {
    公司简介: "测试公司是一家压力传感器制造商。",
    公司定位: "压力传感器制造商",
    投资领域: "先进制造",
    CEO: "待补充",
    创始团队: "待补充",
    核心业务: "研发生产压力传感器",
    产品与服务: "传感器量程覆盖0-100 bar，精度±0.25%，并通过ISO/IEC 17025认证。",
    经营进展: "已推出多款压力传感器",
    商业模式: "产品销售",
    财务与经营数据: "待补充",
    风险与问题: "待补充",
    观点: "待补充"
  });

  assert.ok(result.warnings.some((warning) => warning.code === "precise_claim_evidence_weak"));
  const intent = result.remediationIntents.find((item) => item.code === "verify_precise_claims");
  assert.deepEqual(intent.targetFields, ["business.products"]);
  assert.equal(intent.sourceStrategy, "official_or_independent_sources");
  assert.equal(intent.blocking, false);
});

test("company profile quality observes evidence lineage for the two domestic analysis fields", () => {
  const sourceRefs = [{ sourceId: "source-1", sourceTrust: "official" }];
  const profile = {
    identity: { domain: "example.test" },
    business: {
      technologyProductMoat: {
        value: "专有评测数据形成持续优化闭环。",
        sourceRefs
      }
    },
    assessment: {
      competitionDifferentiation: {
        value: "直接竞品提供公有云服务，公司差异在私有化交付。",
        sourceRefs
      }
    }
  };
  const fields = collectProfileFields(profile);
  const result = evaluateCompanyProfileQuality(profile, {
    技术与产品壁垒: profile.business.technologyProductMoat.value,
    竞争格局与差异化: profile.assessment.competitionDifferentiation.value
  });

  assert.deepEqual(fields.map((field) => field.path), [
    "business.technologyProductMoat",
    "assessment.competitionDifferentiation"
  ]);
  assert.equal(
    result.remediationIntents.some((intent) => intent.code === "supplement_field_evidence"),
    false
  );
  assert.equal(result.blocking, false);
});
