"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  buildMeetingSumMarkdown,
  createMeetingSumPdfService
} = require("../meeting-sum/meeting-sum-pdf-service.js");

function reportFixture() {
  return {
    companyName: "星河科技",
    version: 2,
    status: "published",
    generatedAt: "2026-07-29T00:00:00.000Z",
    sourceDocument: { id: "pdf", filename: "会议纪要.pdf" },
    materialDigest: {
      items: [{
        id: "note-1",
        page: 2,
        topic: "技术讨论",
        kind: "discussion",
        speaker: "研发负责人",
        text: "讨论了硅光 CPO 的部署条件。",
        sourceRef: "pdf",
        fallback: false
      }],
      coverage: { expectedPages: [2], coveredPages: [2], missingPages: [], fallbackPages: [] }
    },
    sections: {
      snapshot: [{ text: "公司提供硅光产品", claimIds: ["c1"], kind: "fact" }],
      technology: [{ text: "核心技术为硅光 CPO", claimIds: ["c1"], kind: "fact" }]
    },
    claims: [{
      id: "c1",
      text: "核心技术为硅光 CPO",
      verificationStatus: "unverified",
      sourceRefs: ["pdf"]
    }],
    sources: [{
      id: "pdf",
      sourceType: "user_pdf",
      title: "会议纪要",
      filename: "会议纪要.pdf"
    }],
    coverage: [{ domain: "financials", status: "not_found", reason: "定向检索未找到可靠信息。" }],
    conflicts: []
  };
}

test("meeting-sum markdown renders only populated company sections and evidence coverage", () => {
  const markdown = buildMeetingSumMarkdown(reportFixture());

  assert.match(markdown, /一页公司摘要/);
  assert.match(markdown, /核心技术研究/);
  assert.doesNotMatch(markdown, /创始人与核心团队/);
  assert.match(markdown, /定向检索未找到可靠信息/);
  assert.match(markdown, /\[S1\]/);
  assert.match(markdown, /公司提供硅光产品 \[S1\]/);
  assert.match(markdown, /核心技术为硅光 CPO \[S1\]/);
  assert.doesNotMatch(markdown, /\n  - 来源：/);
  assert.doesNotMatch(markdown, /\n  - 核实状态：/);
  assert.match(markdown, /> 本节来源：\[S1\]；核验：1 项未独立核实；详情见文末/);
  assert.match(markdown, /> \[S1\] · 会议纪要 · 用户 PDF · 核验：1 项未独立核实/);
  assert.doesNotMatch(markdown, /> 来源说明：本节部分信息/);
  assert.doesNotMatch(markdown, /PDF 会议内容详述|逐页复述/);
  assert.doesNotMatch(markdown, /研发负责人：讨论了硅光 CPO 的部署条件/);
  assert.doesNotMatch(markdown, /材料称/);
});

test("meeting-sum markdown compacts duplicate sources and removes internal claim markers", () => {
  const fixture = reportFixture();
  fixture.sections.technology = [{
    text: "XLM 支持多种国产芯片（claim-027, claim-028）",
    claimIds: ["c1", "c2"],
    kind: "fact"
  }];
  fixture.claims.push({
    id: "c2",
    text: "XLM 支持多种国产芯片",
    verificationStatus: "cross_supported",
    sourceRefs: ["pdf"]
  });

  const markdown = buildMeetingSumMarkdown(fixture);

  assert.match(markdown, /XLM 支持多种国产芯片 \[S1\]/);
  assert.doesNotMatch(markdown, /\[S1\]\[S1\]/);
  assert.doesNotMatch(markdown, /claim-027|claim-028/);
  assert.match(markdown, /核验：1 项未独立核实，1 项已交叉支持/);
});

test("meeting-sum markdown groups repeated quality findings into one readable warning", () => {
  const fixture = reportFixture();
  const metricWarning = "量化数据缺少期间、单位、币种或统计口径，已保留原文且不得归一。";
  fixture.quality = {
    findings: [
      { severity: "warning", domain: "technology", message: metricWarning },
      { severity: "warning", domain: "technology", message: metricWarning },
      { severity: "warning", domain: "financials", message: metricWarning },
      { severity: "warn", domain: "leadership", message: metricWarning },
      { severity: "critical", domain: "identity", message: "目标公司实体存在歧义。" }
    ]
  };

  const markdown = buildMeetingSumMarkdown(fixture);

  assert.equal((markdown.match(/量化数据缺少期间/g) || []).length, 1);
  assert.match(
    markdown,
    /提示｜核心技术研究、财务情况、创始人与核心团队：.*（涉及 4 项）/
  );
  assert.match(markdown, /严重｜公司身份：目标公司实体存在歧义/);
});

test("meeting-sum PDF service returns a validated PDF artifact", async () => {
  let renderedMarkdown = "";
  let renderedProfile = "";
  const service = createMeetingSumPdfService({
    pdfRenderer: async ({ markdown, profile }) => {
      renderedMarkdown = markdown;
      renderedProfile = profile;
      return Buffer.from("%PDF-test");
    },
    coverageService: {
      inspect: async () => ({ ok: true, checkedCount: 3, pageCount: 2, blankPages: [] })
    }
  });
  const result = await service.renderReportPdf(reportFixture());

  assert.equal(result.ok, true);
  assert.equal(result.filename, "星河科技-公司概要与会议内容-v2.pdf");
  assert.equal(result.coverage.checkedCount, 3);
  assert.equal(renderedProfile, "research");
  assert.match(renderedMarkdown, /星河科技公司概要与会议内容报告/);
});

test("meeting-sum PDF service blocks delivery when rendered content is incomplete", async () => {
  const service = createMeetingSumPdfService({
    pdfRenderer: async () => Buffer.from("%PDF-test"),
    coverageService: {
      inspect: async () => ({
        ok: false,
        error: "PDF 内容覆盖检查失败：缺少原 PDF 第 2 页第 1 条"
      })
    }
  });

  const result = await service.renderReportPdf(reportFixture());

  assert.equal(result.ok, false);
  assert.match(result.error, /内容覆盖检查失败/);
});
