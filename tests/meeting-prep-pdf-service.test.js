"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createMeetingPrepPdfService,
  buildMeetingPrepMarkdown
} = require("../meeting-prep/meeting-prep-pdf-service.js");

function sampleBrief() {
  return {
    companyName: "RedX",
    purpose: "technical_diligence",
    version: 2,
    generatedAt: "2026-07-20T08:00:00.000Z",
    gaps: [{ domain: "papers", reason: "论文归属待核实" }],
    sections: {
      executiveSummary: "RedX 基于 xLLM 开展商业研究。",
      company: { summary: "企业情况", evidence: ["S1"] },
      leadership: [{ name: "刘童璇", role: "创始人（用户提供，待核验）" }],
      industry: "行业仍处于早期阶段。",
      papers: [],
      recentDevelopments: ["近期发布新产品"],
      keyJudgments: { risks: ["客户案例需要核实"] },
      questions: {
        mustAsk: ["xLLM 的技术边界是什么？"],
        explore: ["核心客户如何衡量价值？"],
        optional: []
      },
      sources: [{ title: "RedX 官网", url: "https://redx.test" }]
    }
  };
}

test("meeting prep PDF markdown includes the full report and citations", () => {
  const markdown = buildMeetingPrepMarkdown(sampleBrief(), "2026-07-20T09:00:00.000Z");
  assert.match(markdown, /^# RedX会前研究报告/m);
  assert.match(markdown, /## 创始人与核心团队/);
  assert.match(markdown, /刘童璇/);
  assert.match(markdown, /## 论文与技术研究/);
  assert.match(markdown, /xLLM 的技术边界是什么/);
  assert.match(markdown, /https:\/\/redx\.test/);
});

test("meeting prep PDF keeps the complete industry-style ODR body", () => {
  const brief = {
    ...sampleBrief(),
    gaps: [{ domain: "papers", severity: "warn", reason: "论文归属待核实" }],
    researchReportMarkdown: [
      "# 执行摘要与核心结论",
      "",
      "这是 ODR 完整正文中的独有内容。",
      "",
      "# 市场定义、规模与增长驱动",
      "",
      "| 指标 | 数值 |",
      "| --- | --- |",
      "| 市场规模 | 待核验 |"
    ].join("\n")
  };
  const markdown = buildMeetingPrepMarkdown(brief);
  assert.match(markdown, /<!-- pagebreak -->/);
  assert.match(markdown, /# 行业研究正文/);
  assert.match(markdown, /## 执行摘要与核心结论/);
  assert.match(markdown, /ODR 完整正文中的独有内容/);
  assert.doesNotMatch(markdown, /## 资料缺口与核验事项/);
  assert.doesNotMatch(markdown, /## 已抓取并纳入证据集的来源/);
  assert.doesNotMatch(markdown, /domain：papers/);
});

test("meeting prep PDF presents uploaded material as concise decision points before the ODR body", () => {
  const markdown = buildMeetingPrepMarkdown({
    companyName: "Copula",
    purpose: "intro",
    researchReportMarkdown: "# 执行摘要与核心结论\n\n完整研究正文。",
    sections: {
      executiveSummary: "摘要",
      keyJudgments: [],
      materialAnalysis: {
        documents: [{
          filename: "Copula BP.pdf",
          summary: "内部融资演示材料，涵盖产品、团队和融资计划。",
          keyClaims: [
            { text: "创始人曾负责智能体产品。", domain: "团队", confidence: "用户材料自称", sourceIds: ["M1"] },
            { text: "首批数据样本已经就绪。", domain: "产品" },
            { text: "计划融资 300 万美元。", domain: "融资" },
            { text: "2026 Q3 收入预测 1000 万元。", domain: "财务" },
            { text: "第五条低优先级陈述不应进入简版。", domain: "其他" }
          ],
          keyMetrics: ["种子轮融资 300 万美元", "2026 Q3 收入预测 1000 万元"],
          assumptions: "管理层预测未经审计。",
          verificationItems: ["收入预测对应哪些订单？", "融资是否已有领投方？"],
          questions: ["重复问题不在简版展示。"]
        }]
      }
    }
  });

  assert.match(markdown, /## 用户材料要点/);
  assert.match(markdown, /### 《Copula BP\.pdf》/);
  assert.match(markdown, /材料概述：内部融资演示材料/);
  assert.match(markdown, /\*\*关键线索\*\*/);
  assert.match(markdown, /团队：创始人曾负责智能体产品/);
  assert.match(markdown, /\*\*优先核实\*\*/);
  assert.match(markdown, /收入预测对应哪些订单/);
  assert.doesNotMatch(markdown, /第五条低优先级|text：|confidence|sourceIds|关键指标|关键假设|重复问题/);
  assert.ok(markdown.indexOf("用户材料要点") < markdown.indexOf("\n# 行业研究正文"));
});

test("meeting prep PDF uses key metrics when a legacy material has no key claims", () => {
  const markdown = buildMeetingPrepMarkdown({
    companyName: "示例科技",
    sections: {
      materialAnalysis: [{
        filename: "示例材料.pdf",
        keyMetrics: { 融资额: "计划融资 300 万美元", 员工数: "20 人" }
      }]
    }
  });
  assert.match(markdown, /融资额：计划融资 300 万美元/);
  assert.match(markdown, /员工数：20 人/);
});

test("meeting prep PDF removes duplicate embedded cover matter and structured field labels", () => {
  const brief = {
    ...sampleBrief(),
    sections: {
      ...sampleBrief().sections,
      executiveSummary: {
        text: "公开信息尚不能确认 RedX 公司实体。",
        conclusion: "会面应优先核实公司和授权关系。"
      }
    },
    researchReportMarkdown: [
      "# RedX 会前尽调与行业研究报告",
      "",
      "**报告日期：2026年7月20日**",
      "**研究类型：会前尽调与行业研究**",
      "**会面目的：初次介绍**",
      "",
      "---",
      "",
      "## 执行摘要与核心结论",
      "",
      "完整研究结论。",
      "",
      "## 会面问题与尽调清单",
      "",
      "1. 公司注册信息是什么？"
    ].join("\n")
  };
  const markdown = buildMeetingPrepMarkdown(brief);
  assert.equal((markdown.match(/RedX 会前尽调与行业研究报告/g) || []).length, 0);
  assert.equal((markdown.match(/报告日期：2026年7月20日/g) || []).length, 0);
  assert.match(markdown, /- 公开信息尚不能确认 RedX 公司实体。/);
  assert.match(markdown, /- 会面应优先核实公司和授权关系。/);
  assert.doesNotMatch(markdown, /text：|conclusion：/);
  assert.equal((markdown.match(/会面问题与尽调清单/g) || []).length, 1);
});

test("meeting prep PDF localizes known gaps and formats structured judgments", () => {
  const brief = {
    ...sampleBrief(),
    gaps: [{
      domain: "leadership",
      severity: "warn",
      reason: "leadership knowledge is missing"
    }],
    sections: {
      ...sampleBrief().sections,
      keyJudgments: {
        items: [{
          text: "公司实体尚待核实",
          domain: "company",
          confidence: 0.6,
          inference: true
        }]
      }
    }
  };
  const markdown = buildMeetingPrepMarkdown(brief);
  assert.match(markdown, /公司实体尚待核实（领域：公司信息；置信度：60%；性质：推断）/);
  assert.match(markdown, /缺少创始人与核心团队资料/);
  assert.doesNotMatch(markdown, /\\[object Object\\]|leadership knowledge is missing/);
});

test("meeting prep PDF localizes model judgment aliases and confidence levels", () => {
  const markdown = buildMeetingPrepMarkdown({
    ...sampleBrief(),
    purpose: "intro",
    sections: {
      ...sampleBrief().sections,
      keyJudgments: {
        items: [{ judgment: "技术差异化明显", confidence: "high" }]
      }
    }
  });
  assert.match(markdown, /研究目的：初次了解/);
  assert.match(markdown, /技术差异化明显（置信度：高）/);
  assert.doesNotMatch(markdown, /judgment|confidence|Intro Meeting|；high/i);
});

test("meeting prep PDF service produces a stable named PDF", async () => {
  let rendered = null;
  const service = createMeetingPrepPdfService({
    pdfRenderer: async (input) => {
      rendered = input;
      return Buffer.from("%PDF-1.7\nreport");
    }
  });
  const result = await service.renderBriefPdf(sampleBrief());
  assert.equal(result.ok, true);
  assert.equal(result.filename, "RedX-会前研究-v2.pdf");
  assert.match(rendered.markdown, /RedX 基于 xLLM/);
  assert.equal(rendered.document.title, "RedX会前研究报告");
  assert.equal(rendered.profile, "meetingPrep");
});

test("meeting prep PDF service rejects invalid output", async () => {
  const service = createMeetingPrepPdfService({ pdfRenderer: async () => Buffer.from("not pdf") });
  const result = await service.renderBriefPdf(sampleBrief());
  assert.equal(result.ok, false);
  assert.match(result.error, /生成结果无效/);
});

test("meeting prep PDF service uses person and topic when company name is unknown", async () => {
  const service = createMeetingPrepPdfService({
    pdfRenderer: async () => Buffer.from("%PDF-1.7\nreport")
  });
  const result = await service.renderBriefPdf({
    companyName: "",
    subjectName: "刘童璇 · xLLM、商业开发",
    version: 1,
    sections: {}
  });
  assert.equal(result.ok, true);
  assert.equal(result.filename, "刘童璇 · xLLM、商业开发-会前研究-v1.pdf");
});
