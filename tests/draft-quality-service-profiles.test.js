const test = require("node:test");
const assert = require("node:assert/strict");
const { computeDraftQuality: computeQuality } = require("../quality/draft-quality-service.js");
const { createCompanyDraftQualityPolicy } = require("../company/public.js");
const companyQualityPolicy = createCompanyDraftQualityPolicy();
const computeDraftQuality = (input) => computeQuality({ ...input, companyQualityPolicy });
test("computeDraftQuality uses financing radar profile to soften incomplete team details", () => {
  const quality = computeDraftQuality({
    draft: {
      title: "雷达公司",
      type: "公司",
      summary: "雷达公司是一家AI内容生产平台。",
      companyIntro: "雷达公司是一家AI内容生产平台，提供AI视频生成和创意生产力工具。",
      sections: {
        CEO: "当前来源未找到相关可确认信息，需补充材料或人工核验。"
      },
      fieldEvidence: [{
        fieldLabel: "CEO",
        status: "weak"
      }]
    },
    sources: [{ id: "src1", title: "融资新闻", parsedText: "雷达公司是一家AI内容生产平台，完成A轮融资。" }],
    minParsedTextLength: 10,
    qualityProfile: "financing_radar"
  });

  assert.equal(quality.findings.some((finding) => finding.category === "thin_ceo_profile"), false);
  assert.equal(quality.findings.find((finding) => finding.category === "material_evidence_weak")?.severity, "info");
});

test("computeDraftQuality uses US radar profile to soften incomplete team details", () => {
  const quality = computeDraftQuality({
    draft: {
      title: "Radar US",
      type: "公司",
      summary: "Radar US是一家AI内容生产平台。",
      companyIntro: "Radar US是一家AI内容生产平台，提供AI视频生成和创意生产力工具。",
      sections: {
        CEO: "当前来源未找到相关可确认信息，需补充材料或人工核验。"
      },
      fieldEvidence: [{
        fieldLabel: "CEO",
        status: "weak"
      }]
    },
    sources: [{ id: "src1", title: "Funding news", parsedText: "Radar US is an AI content platform that raised a Series A." }],
    minParsedTextLength: 10,
    qualityProfile: "us_company_radar"
  });

  assert.equal(quality.findings.some((finding) => finding.category === "thin_ceo_profile"), false);
  assert.equal(quality.findings.find((finding) => finding.category === "material_evidence_weak")?.severity, "info");
});

test("computeDraftQuality caps financing radar intro structure penalties", () => {
  const quality = computeDraftQuality({
    draft: {
      title: "雷达公司",
      type: "公司",
      summary: "公司名称：雷达公司 融资轮次：A轮 融资金额：数千万人民币。",
      companyIntro: [
        "2. 公司基本信息",
        "公司名称：雷达公司",
        "公司阶段：A轮",
        "",
        "3. 创始团队",
        "当前来源未找到与「CEO」相关的可确认信息。",
        "",
        "4. 公司定位",
        "雷达公司是一家企业知识库公司，面向企业客户提供知识管理、资料检索和自动化研究工具。",
        "",
        "5. 产品与服务",
        "雷达公司提供企业知识库和自动化研究平台。"
      ].join("\n"),
      companyIntroData: {
        basicInfo: { 公司名称: "雷达公司" },
        products: { content: "雷达公司提供企业知识库和自动化研究平台。" }
      },
      sections: {
        公司简介: "1. 一句话简介 雷达公司是一家企业知识库公司。2. 公司基本信息 公司名称：雷达公司。3. 创始团队 当前来源未找到与「CEO」相关的可确认信息。",
        CEO: "当前来源未找到与「CEO」相关的可确认信息。"
      },
      fieldEvidence: [{
        fieldLabel: "CEO",
        status: "weak"
      }]
    },
    sources: [{ id: "src1", title: "融资新闻", parsedText: "雷达公司是一家企业知识库公司，完成A轮融资。" }],
    minParsedTextLength: 10,
    qualityProfile: "financing_radar"
  });

  assert.ok(quality.score > 0);
  assert.equal(quality.findings.find((finding) => finding.category === "company_intro_missing_one_line")?.severity, "warn");
  assert.equal(quality.findings.find((finding) => finding.category === "company_intro_section_template_dump")?.severity, "warn");
});

test("computeDraftQuality softens repeated text for financing radar profile", () => {
  const repeated = "雷达公司是一家企业知识库公司，面向企业客户提供知识管理、资料检索和自动化研究工具。";
  const repeatedSegment = "A".repeat(80);
  const quality = computeDraftQuality({
    draft: {
      title: "雷达公司",
      type: "公司",
      summary: repeated,
      companyIntro: repeated,
      companyIntroData: {
        oneLine: { content: repeated },
        basicInfo: { 公司名称: "雷达公司", 所属行业: "企业知识库" },
        foundingTeam: { content: "当前来源未披露创始团队。" },
        products: { content: repeated }
      },
      sections: {
        公司简介: repeated,
        核心业务: `${repeatedSegment}${repeatedSegment}`
      }
    },
    sources: [{ id: "src1", title: "融资新闻", parsedText: `${repeated} 雷达公司完成A轮融资。` }],
    minParsedTextLength: 10,
    qualityProfile: "financing_radar"
  });

  assert.equal(quality.findings.find((finding) => finding.category === "repeated_text")?.severity, "info");
});

test("computeDraftQuality blocks Momenta-style news one-line and intro template dump", () => {
  const quality = computeDraftQuality({
    draft: {
      title: "Momenta",
      type: "公司",
      summary: "消息称Momenta已秘密递交香港IPO申请，或融资10亿美元。",
      companyIntro: [
        "1. 一句话简介",
        "消息称Momenta已秘密递交香港IPO申请，或融资10亿美元。",
        "",
        "2. 公司基本信息",
        "公司名称：Momenta",
        "",
        "5. 产品与服务",
        "Momenta是一家自动驾驶与物理AI技术公司，面向车企提供量产辅助驾驶、Robotaxi及世界模型驱动的自动驾驶解决方案。"
      ].join("\n"),
      companyIntroData: {
        oneLine: { content: "消息称Momenta已秘密递交香港IPO申请，或融资10亿美元。" },
        basicInfo: { 公司名称: "Momenta" },
        products: { content: "Momenta是一家自动驾驶与物理AI技术公司，面向车企提供量产辅助驾驶、Robotaxi及世界模型驱动的自动驾驶解决方案。" }
      },
      sections: {
        公司简介: "1. 一句话简介 消息称Momenta已秘密递交香港IPO申请，或融资10亿美元。2. 公司基本信息 公司名称：Momenta。5. 产品与服务 Momenta是一家自动驾驶与物理AI技术公司。",
        CEO: "Momenta创始人兼CEO为曹旭东。曹旭东毕业于清华大学，曾任职于微软、商汤等公司。",
        融资历史: "| 时间 | 轮次 | 金额 |\n| --- | --- | --- |\n| 2016年 | A轮 | 500万美元 |\n| 2021年 | C轮 | 5亿美元 |"
      },
      fieldEvidence: [{
        fieldLabel: "CEO",
        sources: [{ quote: "���귭��������ǮҲ���" }]
      }]
    },
    sources: [{
      id: "src1",
      title: "Momenta资料",
      parsedText: "Momenta是一家自动驾驶技术公司。Momenta曾完成B轮融资，此后完成C轮融资。"
    }],
    minParsedTextLength: 10
  });

  assert.equal(quality.status, "blocked");
  assert.ok(quality.findings.some((finding) => finding.category === "company_one_line_not_definition"));
  assert.ok(quality.findings.some((finding) => finding.category === "company_intro_section_template_dump"));
  assert.ok(quality.findings.some((finding) => finding.category === "basic_info_missing_ceo_from_sections"));
  assert.ok(quality.findings.some((finding) => finding.category === "financing_history_missing_known_round"));
  assert.ok(quality.findings.some((finding) => finding.category === "evidence_quote_garbled"));
});
