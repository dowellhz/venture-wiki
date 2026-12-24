"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  inspectCompanyPublicationIntegrity
} = require("../company/quality/company-publication-integrity.js");

function company(overrides = {}) {
  return {
    title: "智推时代",
    type: "公司",
    summary: "智推时代是一家生成式优化技术公司，面向企业提供自动化决策产品。",
    companyIntroData: {
      basicInfo: { 公司名称: "智推时代", CEO: "张三" },
      financing: { rounds: [] }
    },
    sections: {
      CEO: "张三是智推时代首席执行官，负责公司战略与产品研发。"
    },
    fieldEvidence: [{ fieldLabel: "公司名称", status: "verified", sources: [{ quote: "智推时代" }] }],
    ...overrides
  };
}

test("publication integrity blocks a structured company identity mismatch", () => {
  const findings = inspectCompanyPublicationIntegrity(company({
    companyIntroData: {
      basicInfo: { 公司名称: "上海小哥引擎", CEO: "张三" },
      financing: { rounds: [] }
    }
  }), { profile: "financing_radar" });

  assert(findings.some((finding) => finding.category === "company_identity_mismatch" && finding.severity === "error"));
});

test("publication integrity blocks contradictory CEO fields", () => {
  const findings = inspectCompanyPublicationIntegrity(company({
    companyIntroData: {
      basicInfo: { 公司名称: "智推时代", CEO: "杨鹏" },
      financing: { rounds: [] }
    },
    sections: { CEO: "彭杨是智推时代首席执行官，负责公司全球业务。" }
  }), { profile: "financing_radar" });

  assert(findings.some((finding) => finding.category === "company_leadership_mismatch"));
});

test("publication integrity treats an academic title as the same CEO identity", () => {
  const findings = inspectCompanyPublicationIntegrity(company({
    title: "Tikva Allocell",
    companyIntroData: {
      basicInfo: { 公司名称: "Tikva Allocell", CEO: "Ivan Horak" },
      financing: { rounds: [] }
    },
    sections: {
      CEO: "Dr. Ivan Horak 担任公司首席执行官，在全球制药行业拥有超过20年经验。"
    }
  }), { profile: "financing_radar" });

  assert.equal(findings.some((finding) => finding.category === "company_leadership_mismatch"), false);
});

test("publication integrity rejects unrelated pages in a radar source bundle", () => {
  const findings = inspectCompanyPublicationIntegrity(company(), {
    profile: "financing_radar",
    sources: [{
      publicPages: [{
        title: "智推时代完成天使轮融资",
        rawText: "智推时代是一家生成式优化技术公司，近日完成数千万元天使轮融资。".repeat(3)
      }, {
        title: "上海小哥引擎企业介绍",
        rawText: "上海小哥引擎是一家广告技术企业，提供品牌营销与流量服务。".repeat(3)
      }]
    }]
  });

  assert(findings.some((finding) => finding.category === "company_source_entity_mismatch"));
});

test("publication integrity honors structured semantic source decisions", () => {
  const findings = inspectCompanyPublicationIntegrity(company(), {
    profile: "financing_radar",
    sources: [{
      publicPages: [{
        title: "公司产品介绍",
        rawText: "该公司提供企业自动化决策产品和知识库服务。".repeat(5),
        entityRelevance: { decision: "accepted", confidence: 0.95 }
      }, {
        title: "智推时代同名项目",
        rawText: "智推时代是一个与目标公司无关的开源项目。".repeat(5),
        entityRelevance: { decision: "rejected", confidence: 0.98 }
      }]
    }]
  });

  assert.equal(findings.filter((finding) => finding.category === "company_source_entity_mismatch").length, 1);
});

test("publication integrity blocks an explicitly unknown same-name source", () => {
  const findings = inspectCompanyPublicationIntegrity(company(), {
    profile: "financing_radar",
    sources: [{
      publicPages: [{
        title: "深圳市智推时代有限公司",
        rawText: "深圳市智推时代有限公司成立于2020年，主营广告技术和品牌营销服务。".repeat(4),
        entityRelevance: { decision: "unknown", confidence: 0 }
      }]
    }]
  });

  assert(findings.some((finding) => finding.category === "company_source_entity_mismatch"));
});

test("publication integrity rejects financing round regression by date", () => {
  const findings = inspectCompanyPublicationIntegrity(company({
    companyIntroData: {
      basicInfo: { 公司名称: "智推时代", CEO: "张三" },
      financing: {
        rounds: [
          { date: "2025年6月", round: "Pre-A+轮", amount: "数千万元" },
          { date: "2026年6月", round: "Pre-A轮", amount: "数千万元" }
        ]
      }
    }
  }), { profile: "financing_radar" });

  assert(findings.some((finding) => finding.category === "financing_round_regression"));
});

test("publication integrity rejects semantic content in the financial section", () => {
  const findings = inspectCompanyPublicationIntegrity(company({
    sections: {
      CEO: "张三是智推时代首席执行官。",
      财务与经营数据: "公司主要通过订阅制向企业客户提供软件服务，并按项目收取实施费用。"
    }
  }), { profile: "financing_radar" });

  assert(findings.some((finding) => finding.category === "company_section_semantic_mismatch"));
});

test("publication integrity rejects business model prose in the financial section", () => {
  const findings = inspectCompanyPublicationIntegrity(company({
    sections: {
      CEO: "张三是智推时代首席执行官。",
      财务与经营数据: "公司通过设计、生产和销售光电子器件获得收入，客户覆盖数据中心企业，采用直接销售模式。"
    }
  }), { profile: "financing_radar" });

  assert(findings.some((finding) => finding.category === "company_section_semantic_mismatch"));
});

test("publication integrity rejects a stale current financing round", () => {
  const findings = inspectCompanyPublicationIntegrity(company({
    sections: {
      CEO: "张三是智推时代首席执行官。",
      本轮融资: "| 时间 | 轮次 | 金额 |\n| --- | --- | --- |\n| 2026年3月 | 种子轮 | - |",
      融资历史: "| 时间 | 轮次 | 金额 |\n| --- | --- | --- |\n| 2026年3月 | 种子轮 | - |\n| 2026年7月 | 种子++轮 | - |"
    }
  }), { profile: "financing_radar" });

  assert(findings.some((finding) => finding.category === "financing_current_round_stale"));
});

test("publication integrity rejects a radar field-dump summary", () => {
  const findings = inspectCompanyPublicationIntegrity(company({
    summary: "公司名称：CuFlow 融资轮次：天使轮 融资金额：数千万元 投资方：测试资本"
  }), { profile: "financing_radar" });

  assert(findings.some((finding) => finding.category === "radar_company_summary_not_definition"));
});

test("publication integrity rejects source chrome even when it contains definition words", () => {
  const findings = inspectCompanyPublicationIntegrity(company({
    title: "INMOTION乐行天下",
    summary: "INMOTION乐行天下com/编辑维护8532项目简介INMOTION SCV乐行体感车是一个智能出行交通工具。"
  }), { profile: "financing_radar" });

  assert(findings.some((finding) => finding.category === "radar_company_summary_not_definition"));
});

test("publication integrity rejects a definition for another named company", () => {
  const findings = inspectCompanyPublicationIntegrity(company({
    title: "AegisAI",
    summary: "Fastdata极数是一家数字技术服务与数据研究分析公司。"
  }), { profile: "financing_radar" });

  assert(findings.some((finding) => finding.category === "company_definition_entity_mismatch"));
});

test("publication integrity accepts a target company definition using 致力于", () => {
  const findings = inspectCompanyPublicationIntegrity(company({
    title: "星际荣耀",
    summary: "星际荣耀公司致力于研发商业运载火箭并提供系统性发射解决方案，面向全球商业航天客户提供发射服务。",
    companyIntroData: {
      basicInfo: { 公司名称: "星际荣耀", CEO: "彭小波" },
      financing: { rounds: [] }
    },
    sections: {
      CEO: "彭小波是星际荣耀首席执行官。"
    }
  }), { profile: "financing_radar" });

  assert.equal(findings.some((finding) => finding.category === "company_definition_entity_mismatch"), false);
});

test("publication integrity rejects an investor appendix used as the target company definition", () => {
  const findings = inspectCompanyPublicationIntegrity(company({
    title: "FiSee AI",
    summary: "FiSee AI关于林川创投：林川创投（江西）有限公司专注早期科技投资，聚焦新一代信息技术和智能制造领域。"
  }), { profile: "financing_radar" });

  assert(findings.some((finding) => finding.category === "company_definition_entity_mismatch"));
});

test("publication integrity accepts a consistent evidence-backed radar company", () => {
  const findings = inspectCompanyPublicationIntegrity(company(), {
    profile: "financing_radar",
    sources: [{
      publicPages: [{
        title: "智推时代公司与融资介绍",
        rawText: "智推时代是一家生成式优化技术公司，面向企业提供自动化决策产品，并已完成天使轮融资。".repeat(3)
      }]
    }]
  });

  assert.deepEqual(findings, []);
});
