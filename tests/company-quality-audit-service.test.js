/* eslint no-unused-vars: 0 -- split scenario files intentionally share a stable fixture preamble */
const test = require("node:test");

const assert = require("node:assert/strict");

const {
  inspectCompanyQuality,
  canonicalizeCompanyEntry,
  isCompanyDefinitionText,
  isFinancingFieldDump,
  extractCeoName,
  collectRounds
} = require("../company/quality/company-quality-audit-service.js");

test("company quality audit flags company intro template dump in sections", () => {
  const result = inspectCompanyQuality({
    title: "测试公司",
    type: "公司",
    summary: "测试公司是一家企业服务公司。",
    companyIntroData: { oneLine: { content: "测试公司是一家企业服务公司。" } },
    sections: {
      公司简介: "1. 一句话简介 测试公司是一家企业服务公司。2. 公司基本信息 公司名称：测试公司。3. 创始团队 创始人张三。"
    }
  });

  assert(result.findings.some((finding) => finding.category === "company_intro_section_template_dump" && finding.severity === "error"));
});

test("company quality audit rejects financing field dumps in company intro fields", () => {
  const fieldDump = "公司名称：Bland AI 融资日期：2026-06-24 融资轮次：C轮 融资金额：5000万美元 投资方：Dell Technologies Capital、Y Combinator";
  const entry = {
    title: "Bland AI",
    type: "公司",
    summary: fieldDump,
    companyIntroData: {
      oneLine: { content: fieldDump },
      products: { content: "Bland AI是一家企业级对话式人工智能平台提供商，面向企业客户提供可构建、测试和部署的AI电话代理服务。" }
    },
    sections: {
      公司简介: fieldDump
    }
  };
  const audit = inspectCompanyQuality(entry, { profile: "financing_radar" });
  const result = canonicalizeCompanyEntry(entry, { profile: "financing_radar" });

  assert.equal(isFinancingFieldDump(fieldDump), true);
  assert.equal(isCompanyDefinitionText(fieldDump), false);
  assert(audit.findings.some((finding) => finding.category === "company_intro_section_financing_field_dump"));
  assert.equal(result.entry.summary, "Bland AI是一家企业级对话式人工智能平台提供商，面向企业客户提供可构建、测试和部署的AI电话代理服务。");
  assert.equal(result.entry.companyIntroData.oneLine.content, result.entry.summary);
  assert.equal(result.entry.sections.公司简介, result.entry.summary);
  assert.equal(result.audit.findings.some((finding) => finding.category === "company_intro_section_financing_field_dump"), false);
});

test("company canonicalizer replaces an investor appendix without deleting financing evidence", () => {
  const polluted = "FiSee AI关于林川创投：林川创投（江西）有限公司专注早期科技投资，聚焦新一代信息技术和智能制造领域。";
  const clean = "FiSee AI是双用户定位的学术垂直AI检索服务商，依托混合代理架构实现论文智能解析和多模态学术资料检索，兼顾科研工作者专业调研与大众权威科普阅读需求。";
  const financing = "FiSee AI完成A+轮融资，林川创投参与投资。";
  const result = canonicalizeCompanyEntry({
    title: "FiSee AI",
    type: "公司",
    summary: polluted,
    companyIntroData: {
      basicInfo: { 公司名称: "FiSee AI" },
      oneLine: { content: polluted }
    },
    sections: {
      公司简介: polluted,
      核心业务: clean,
      本轮融资: financing
    }
  }, { profile: "financing_radar" });

  assert.equal(result.entry.summary, clean);
  assert.equal(result.entry.companyIntroData.oneLine.content, clean);
  assert.equal(result.entry.sections.公司简介, clean);
  assert.equal(result.entry.sections.本轮融资, financing);
  assert.equal(result.audit.findings.some((finding) => finding.category === "company_definition_entity_mismatch"), false);
});

test("company quality audit softens intro template dump for financing radar profile", () => {
  const result = inspectCompanyQuality({
    title: "测试公司",
    type: "公司",
    summary: "测试公司是一家企业服务公司。",
    companyIntroData: { oneLine: { content: "测试公司是一家企业服务公司。" } },
    sections: {
      公司简介: "1. 一句话简介 测试公司是一家企业服务公司。2. 公司基本信息 公司名称：测试公司。3. 创始团队 创始人张三。"
    }
  }, { profile: "financing_radar" });

  assert(result.findings.some((finding) => finding.category === "company_intro_section_template_dump" && finding.severity === "warn"));
});

test("company quality audit reports CEO missing from basic info when section has exact CEO name", () => {
  const result = inspectCompanyQuality({
    title: "Momenta",
    type: "公司",
    summary: "Momenta是一家自动驾驶技术公司。",
    companyIntroData: {
      oneLine: { content: "Momenta是一家自动驾驶技术公司。" },
      basicInfo: { 公司名称: "Momenta" }
    },
    sections: {
      CEO: "Momenta创始人兼CEO为曹旭东。曹旭东毕业于清华大学，曾任职于微软、商汤等公司。"
    }
  });

  assert.equal(extractCeoName("Momenta创始人兼CEO为曹旭东。", { companyName: "Momenta" }), "曹旭东");
  assert(result.findings.some((finding) => finding.category === "basic_info_missing_ceo_from_sections"));
  assert.deepEqual(result.suggestions.find((item) => item.field === "companyIntroData.basicInfo.CEO")?.value, "曹旭东");
});

test("company quality audit reuses company intro CEO normalization", () => {
  const result = canonicalizeCompanyEntry({
    title: "咖爷科技",
    type: "公司",
    summary: "咖爷科技是一家商用咖啡机企业。",
    companyIntroData: {
      oneLine: { content: "咖爷科技是一家商用咖啡机企业。" },
      basicInfo: { 公司名称: "咖爷科技（苏州）有限公司" }
    },
    sections: {
      CEO: "吴鹏是咖爷科技的创始人兼CEO。"
    }
  });

  assert.equal(result.entry.companyIntroData.basicInfo.CEO, "吴鹏");
});

test("company quality audit detects financing rounds present in sources but missing from history", () => {
  const result = inspectCompanyQuality({
    title: "测试公司",
    type: "公司",
    summary: "测试公司是一家自动驾驶技术公司。",
    companyIntroData: { oneLine: { content: "测试公司是一家自动驾驶技术公司。" } },
    sections: {
      融资历史: [
        "| 时间 | 轮次 | 金额 | 投资方 |",
        "| --- | --- | --- | --- |",
        "| 2016年 | A轮 | 500万美元 | 蓝湖资本 |",
        "| 2021年 | C轮 | 5亿美元 | 上汽集团 |"
      ].join("\n")
    }
  }, {
    sources: [{ parsedText: "测试公司曾完成B轮融资，此后于2021年完成C轮融资。" }]
  });

  assert.deepEqual(Array.from(collectRounds("A轮 B轮 C轮")), ["A轮", "B轮", "C轮"]);
  assert(result.findings.some((finding) => finding.category === "financing_history_missing_known_round" && finding.severity === "warn" && /B轮/.test(finding.message)));
});

test("company quality audit recognizes English Series rounds", () => {
  const rounds = collectRounds("Acme raised a Series A before completing its Series C round.");

  assert.deepEqual(Array.from(rounds), ["A轮", "C轮"]);
});

test("company quality audit flags garbled evidence quotes", () => {
  const result = inspectCompanyQuality({
    title: "Momenta",
    type: "公司",
    summary: "Momenta是一家自动驾驶技术公司。",
    companyIntroData: { oneLine: { content: "Momenta是一家自动驾驶技术公司。" } },
    sections: {},
    fieldEvidence: [{
      fieldLabel: "CEO",
      sources: [{ quote: "���귭��������ǮҲ���" }]
    }]
  });

  assert(result.findings.some((finding) => finding.category === "evidence_quote_garbled"));
});

test("company canonicalizer fixes deterministic Momenta-style structure issues before quality gate", () => {
  const result = canonicalizeCompanyEntry({
    title: "Momenta",
    type: "公司",
    summary: "消息称Momenta已秘密递交香港IPO申请，或融资10亿美元。",
    companyIntroData: {
      oneLine: { content: "消息称Momenta已秘密递交香港IPO申请，或融资10亿美元。" },
      basicInfo: { 公司名称: "Momenta" },
      products: { content: "Momenta是一家自动驾驶与物理AI技术公司，面向车企提供量产辅助驾驶、Robotaxi及世界模型驱动的自动驾驶解决方案。" }
    },
    sections: {
      公司简介: "1. 一句话简介 消息称Momenta已秘密递交香港IPO申请。2. 公司基本信息 公司名称：Momenta。5. 产品与服务 Momenta是一家自动驾驶与物理AI技术公司。",
      CEO: "Momenta创始人兼CEO为曹旭东。曹旭东毕业于清华大学，曾任职于微软、商汤等公司。",
      融资历史: "| 时间 | 轮次 | 金额 |\n| --- | --- | --- |\n| 2016年 | A轮 | 500万美元 |\n| 2021年 | C轮 | 5亿美元 |"
    }
  }, {
    sources: [{ parsedText: "Momenta曾完成B轮融资，此后完成C轮融资。" }]
  });

  assert.equal(result.entry.summary, "Momenta是一家自动驾驶与物理AI技术公司，面向车企提供量产辅助驾驶、Robotaxi及世界模型驱动的自动驾驶解决方案。");
  assert.equal(result.entry.companyIntroData.oneLine.content, result.entry.summary);
  assert.equal(result.entry.sections.公司简介, result.entry.summary);
  assert.equal(result.entry.companyIntroData.basicInfo.CEO, "曹旭东");
  assert.deepEqual(result.changes.map((change) => change.field), [
    "summary",
    "companyIntroData.oneLine.content",
    "sections.公司简介",
    "companyIntroData.basicInfo.CEO"
  ]);
  assert.equal(result.audit.findings.some((finding) => finding.category === "company_one_line_not_definition"), false);
  assert.equal(result.audit.findings.some((finding) => finding.category === "company_intro_section_template_dump"), false);
  assert.equal(result.audit.findings.some((finding) => finding.category === "basic_info_missing_ceo_from_sections"), false);
  assert.equal(result.audit.findings.some((finding) => finding.category === "financing_history_missing_known_round"), true);
});

test("company canonicalizer moves business model prose out of the financial section", () => {
  const misplaced = "公司通过设计、生产和销售光电子器件获得收入，采用直接销售模式服务数据中心客户。";
  const result = canonicalizeCompanyEntry({
    title: "瑞康光联",
    type: "公司",
    summary: "瑞康光联是一家光电子器件研发与制造公司。",
    companyIntroData: { oneLine: { content: "瑞康光联是一家光电子器件研发与制造公司。" } },
    sections: {
      公司简介: "瑞康光联是一家光电子器件研发与制造公司。",
      财务与经营数据: misplaced
    }
  }, { profile: "financing_radar" });

  assert.equal(result.entry.sections.财务与经营数据, undefined);
  assert.equal(result.entry.sections.商业模式, misplaced);
  assert(result.changes.some((change) => change.field === "sections.财务与经营数据"));
  assert.equal(result.audit.findings.some((finding) => finding.category === "company_section_semantic_mismatch"), false);
});

test("company canonicalizer backfills missing one-line definition", () => {
  const result = canonicalizeCompanyEntry({
    title: "测试公司",
    type: "公司",
    summary: "测试公司是一家企业知识库公司。",
    companyIntroData: {
      products: {
        content: "测试公司是一家企业知识库公司，面向企业客户提供知识管理、资料检索和自动化研究工具。"
      }
    },
    sections: {}
  });

  assert.equal(result.entry.companyIntroData.oneLine.content, "测试公司是一家企业知识库公司，面向企业客户提供知识管理、资料检索和自动化研究工具。");
  assert(result.changes.some((change) => change.field === "companyIntroData.oneLine.content"));
});

test("financing radar publication blocks unresolved AI participant review without deleting draft content", () => {
  const entry = {
    title: "星环聚能",
    type: "公司",
    summary: "星环聚能是一家聚变能源企业。",
    companyIntroData: { oneLine: { content: "星环聚能是一家聚变能源企业。" } },
    sections: {
      本轮融资: "| 时间 | 轮次 | 股权投资方 |\n| --- | --- | --- |\n| - | A+轮 | 负三角球形托卡马克 |"
    },
    fundingParticipantReview: {
      status: "unresolved",
      reason: "source_evidence_not_verified"
    }
  };

  const result = inspectCompanyQuality(entry, { profile: "financing_radar" });

  assert.equal(entry.sections.本轮融资.includes("负三角球形托卡马克"), true);
  assert.equal(result.findings.find((finding) => finding.category === "funding_participant_review_unresolved")?.severity, "error");
});
