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

test("company quality audit rejects news-style one-line intros and suggests business definition", () => {
  const result = inspectCompanyQuality({
    title: "Momenta",
    type: "公司",
    summary: "消息称Momenta已秘密递交香港IPO申请，或融资10亿美元。",
    companyIntroData: {
      oneLine: { content: "消息称Momenta已秘密递交香港IPO申请，或融资10亿美元。" },
      products: { content: "Momenta是一家自动驾驶与物理AI技术公司，面向车企提供量产辅助驾驶、Robotaxi及世界模型驱动的自动驾驶解决方案。" }
    },
    sections: {}
  });

  assert(result.findings.some((finding) => finding.category === "company_summary_not_definition"));
  assert(result.findings.some((finding) => finding.category === "company_one_line_not_definition" && finding.severity === "error"));
  assert.deepEqual(result.suggestions.find((item) => item.field === "companyIntroData.oneLine.content")?.value, "Momenta是一家自动驾驶与物理AI技术公司，面向车企提供量产辅助驾驶、Robotaxi及世界模型驱动的自动驾驶解决方案。");
});

test("company canonicalizer replaces a definition copied from another company", () => {
  const polluted = "Fastdata极数是一家具备全球服务能力的数字技术与数据研究分析公司。";
  const clean = "AegisAI是一家面向企业安全团队提供AI原生邮件威胁防护的平台。";
  const result = canonicalizeCompanyEntry({
    title: "AegisAI",
    type: "公司",
    summary: polluted,
    companyIntroData: {
      basicInfo: { 公司名称: "AegisAI" },
      oneLine: { content: polluted }
    },
    sections: {
      公司简介: polluted,
      核心业务: clean
    }
  }, { profile: "financing_radar" });

  assert.equal(result.entry.summary, clean);
  assert.equal(result.entry.companyIntroData.oneLine.content, clean);
  assert.equal(result.entry.sections.公司简介, clean);
  assert.equal(result.audit.findings.some((finding) => finding.category === "company_definition_entity_mismatch"), false);
});

test("company definition subject matching does not treat provider nouns as attribution verbs", () => {
  const result = canonicalizeCompanyEntry({
    title: "蚂蚁动力",
    type: "公司",
    summary: "蚂蚁动力 - 公司详情 - 产品介绍。",
    companyIntroData: {
      basicInfo: { 公司名称: "江苏蚂蚁动力科技有限公司" },
      oneLine: {
        content: "江苏蚂蚁动力科技有限公司是压电微泵及微流体系统解决方案提供商，专注于微流体芯片泵研发。"
      }
    },
    sections: {
      核心业务: "公司专注于微流体芯片泵研发。"
    }
  });

  assert.match(result.entry.summary, /压电微泵及微流体系统解决方案提供商/);
});

test("company quality audit softens definition issues for financing radar profile", () => {
  const result = inspectCompanyQuality({
    title: "测试公司",
    type: "公司",
    summary: "公司名称：测试公司 融资轮次：A轮。",
    companyIntroData: {
      oneLine: { content: "消息称测试公司完成A轮融资。" },
      products: { content: "测试公司是一家企业知识库公司，面向企业客户提供资料检索和自动化研究工具。" }
    },
    sections: {}
  }, { profile: "financing_radar" });

  assert.equal(result.findings.find((finding) => finding.category === "company_summary_not_definition")?.severity, "info");
  assert.equal(result.findings.find((finding) => finding.category === "company_one_line_not_definition")?.severity, "warn");
});

test("company quality audit does not promote founder and general manager to CEO", () => {
  const entry = {
    title: "辰显光电",
    type: "公司",
    summary: "辰显光电是一家Micro-LED显示技术公司。",
    companyIntroData: {
      oneLine: { content: "辰显光电是一家Micro-LED显示技术公司。" },
      basicInfo: { 公司名称: "辰显光电" },
      foundingTeam: { content: "黄秀颀，辰显光电创始人兼总经理。" }
    },
    sections: {
      创始团队: "黄秀颀，辰显光电创始人兼总经理。"
    }
  };
  const audit = inspectCompanyQuality(entry);
  const result = canonicalizeCompanyEntry(entry);

  assert.equal(result.entry.companyIntroData.basicInfo.CEO, undefined);
  assert.equal(audit.findings.some((finding) => finding.category === "basic_info_missing_ceo_from_sections"), false);
});

test("company quality audit softens missing financing rounds for financing radar profile", () => {
  const result = inspectCompanyQuality({
    title: "测试公司",
    type: "公司",
    summary: "测试公司是一家自动驾驶技术公司。",
    companyIntroData: { oneLine: { content: "测试公司是一家自动驾驶技术公司。" } },
    sections: {
      融资历史: "| 时间 | 轮次 | 金额 | 投资方 |\n| --- | --- | --- | --- |\n| 2026年 | B轮 | 数亿元 | 测试资本 |"
    }
  }, {
    profile: "financing_radar",
    sources: [{ parsedText: "测试公司历史上曾完成A轮融资，最新完成B轮融资。" }]
  });

  assert(result.findings.some((finding) => finding.category === "financing_history_missing_known_round" && finding.severity === "info" && /A轮/.test(finding.message)));
});

test("company canonicalizer backfills financing history only from structured financing rounds", () => {
  const result = canonicalizeCompanyEntry({
    title: "Momenta",
    type: "公司",
    summary: "Momenta是一家自动驾驶与物理AI技术公司。",
    companyIntroData: {
      oneLine: { content: "Momenta是一家自动驾驶与物理AI技术公司。" },
      financing: {
        rounds: [
          { date: "2016年", round: "A轮", amount: "500万美元", investors: "蓝湖资本" },
          { date: "2018年", round: "B轮", amount: "2亿美元", investors: "腾讯、招商局资本" },
          { date: "2021年", round: "C轮", amount: "5亿美元", investors: "上汽集团、通用汽车" }
        ]
      }
    },
    sections: {
      融资历史: [
        "| 时间 | 轮次 | 金额 | 投资方 |",
        "| --- | --- | --- | --- |",
        "| 2016年 | A轮 | 500万美元 | 蓝湖资本 |",
        "| 2021年 | C轮 | 5亿美元 | 上汽集团、通用汽车 |"
      ].join("\n")
    }
  }, {
    sources: [{ parsedText: "Momenta曾完成B轮融资，此后完成C轮融资。" }]
  });

  assert(result.changes.some((change) => change.field === "sections.融资历史"));
  assert.match(result.entry.sections.融资历史, /\| 2018年 \| B轮 \| 2亿美元 \| 腾讯、招商局资本 \|/);
  assert.equal(result.audit.findings.some((finding) => finding.category === "financing_history_missing_known_round"), false);
});

test("company canonicalizer removes garbled field evidence quotes before publish", () => {
  const result = canonicalizeCompanyEntry({
    title: "Momenta",
    type: "公司",
    summary: "Momenta是一家自动驾驶技术公司。",
    companyIntroData: { oneLine: { content: "Momenta是一家自动驾驶技术公司。" } },
    fieldEvidence: [{
      fieldLabel: "CEO",
      status: "verified",
      confidence: 0.8,
      reasons: ["一手或官方来源支撑"],
      sources: [
        { sourceId: "src_bad", sourceTitle: "乱码来源", quote: "���귭��������ǮҲ���" },
        { sourceId: "src_ok", sourceTitle: "正常来源", quote: "Momenta创始人兼CEO为曹旭东。" }
      ]
    }]
  });

  assert(result.changes.some((change) => change.field === "fieldEvidence"));
  assert.deepEqual(result.entry.fieldEvidence[0].sources.map((source) => source.sourceId), ["src_ok"]);
  assert.equal(result.audit.findings.some((finding) => finding.category === "evidence_quote_garbled"), false);
});

test("company canonicalizer removes placeholder-only sections before quality gate", () => {
  const result = canonicalizeCompanyEntry({
    title: "测试公司",
    type: "公司",
    summary: "测试公司是一家企业知识库公司。",
    companyIntroData: { oneLine: { content: "测试公司是一家企业知识库公司。" } },
    sections: {
      公司简介: "测试公司是一家企业知识库公司。",
      CEO: "当前来源未找到相关可确认信息，需补充材料或人工核验。",
      融资历史: "暂无资料。"
    }
  });

  assert.equal(result.entry.sections.CEO, undefined);
  assert.equal(result.entry.sections.融资历史, undefined);
  assert(result.changes.some((change) => change.field === "sections"));
  assert.equal(result.audit.findings.some((finding) => finding.category === "company_section_placeholder"), false);
});

test("company canonicalizer removes field-specific placeholder-only sections", () => {
  const result = canonicalizeCompanyEntry({
    title: "测试公司",
    type: "公司",
    summary: "测试公司是一家企业知识库公司。",
    companyIntroData: { oneLine: { content: "测试公司是一家企业知识库公司。" } },
    sections: {
      公司简介: "测试公司是一家企业知识库公司。",
      竞争对手: "当前来源未找到与「竞争对手」相关的可确认信息，需补充材料或人工核验。"
    }
  });

  assert.equal(result.entry.sections.竞争对手, undefined);
});

test("company canonicalizer projects structured current financing into published text", () => {
  const result = canonicalizeCompanyEntry({
    title: "瑞康光联",
    type: "公司",
    summary: "瑞康光联是一家从事光电子器件研发、生产和销售的科技企业。",
    sections: {
      公司简介: "瑞康光联是一家从事光电子器件研发、生产和销售的科技企业。",
      本轮融资: "轮次：天使轮；投资方：玖睿基金"
    },
    formattedSections: {
      本轮融资: {
        kind: "financingData",
        section: "本轮融资",
        rounds: [{
          date: "2026年7月26日",
          round: "A轮",
          investors: "玖睿基金",
          useOfFunds: "研发中心扩建及市场拓展"
        }]
      }
    },
    companyIntroData: {},
    fieldEvidence: []
  }, { profile: "financing_radar" });

  assert.match(result.entry.sections.本轮融资, /\| 2026年7月26日 \| A轮 \|/);
  assert.doesNotMatch(result.entry.sections.本轮融资, /天使轮/);
  assert(result.changes.some((change) => change.field === "sections.本轮融资"));
});

test("company quality audit softens placeholder sections for financing radar profile", () => {
  const result = inspectCompanyQuality({
    title: "测试公司",
    type: "公司",
    summary: "测试公司是一家企业知识库公司。",
    companyIntroData: { oneLine: { content: "测试公司是一家企业知识库公司。" } },
    sections: {
      竞争对手: "当前来源未找到与「竞争对手」相关的可确认信息，需补充材料或人工核验。"
    }
  }, { profile: "financing_radar" });

  assert.equal(result.findings.find((finding) => finding.category === "company_section_placeholder")?.severity, "info");
});
