"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  buildDeterministicSections,
  displayClaimText,
  sanitizeSections
} = require("../meeting-sum/meeting-sum-report-builder-service.js");
const {
  buildMeetingSumMarkdown,
  createMeetingSumPdfService
} = require("../meeting-sum/meeting-sum-pdf-service.js");

test("meeting-sum deterministic report and PDF render evidence labels without inventing fields", async () => {
  const claims = [
    {
      id: "u",
      text: "公司称：提供产品 A",
      domain: "products",
      claimType: "reported",
      verificationStatus: "unverified",
      sourceRefs: ["pdf"]
    },
    {
      id: "s",
      text: "管理层表示提供订阅服务",
      domain: "businessModel",
      claimType: "reported",
      verificationStatus: "source_consistent",
      sourceRefs: ["official"]
    },
    {
      id: "a",
      text: "这可能形成规模效应",
      domain: "positioning",
      claimType: "analysis",
      verificationStatus: "unverified",
      sourceRefs: ["pdf"]
    },
    {
      id: "c",
      text: "融资金额为一亿元",
      domain: "funding",
      claimType: "conflict",
      verificationStatus: "conflicted",
      sourceRefs: ["media"]
    }
  ];
  const sections = buildDeterministicSections(claims, [{
    domain: "funding",
    metric: "融资金额",
    claimIds: ["c"]
  }]);
  assert.equal(displayClaimText(claims[0]), "提供产品 A");
  assert.equal(displayClaimText(claims[1]), "提供订阅服务");
  assert.equal(sections.positioning[0].kind, "analysis");
  assert.equal(sections.funding.length, 0);
  assert.equal(sections.risks[0].kind, "conflict");
  assert.equal(sanitizeSections({
    products: [{ text: "无效", claimIds: ["missing"], kind: "fact" }]
  }, new Map(claims.map((claim) => [claim.id, claim]))).products.length, 0);

  const sourceTypes = [
    "user_pdf", "regulatory", "registry", "patent", "paper", "standard",
    "company_official", "management_statement", "investor", "customer",
    "partner", "media", "database", "web", "other"
  ];
  const sources = sourceTypes.map((sourceType, index) => ({
    id: index === 0 ? "pdf" : index === 6 ? "official" : index === 11 ? "media" : `s${index}`,
    sourceType,
    title: `来源 ${index}`,
    page: index === 0 ? 1 : null,
    url: index ? `https://example.com/${index}` : ""
  }));
  const markdown = buildMeetingSumMarkdown({
    companyName: "星河科技",
    version: 2,
    status: "needs_review",
    generatedAt: "invalid",
    sourceDocument: {},
    sections,
    claims,
    sources,
    coverage: [
      { domain: "team", status: "not_mentioned" },
      { domain: "funding", status: "not_found", reason: "无结果" },
      { domain: "technology", status: "search_failed" },
      { domain: "other", status: "not_applicable" },
      { domain: "custom", status: "custom" }
    ],
    quality: {
      findings: [
        {
          code: "identity_ambiguous",
          domain: "identity",
          severity: "critical",
          blocking: true,
          message: "目标公司实体存在歧义。"
        },
        {
          code: "research_gap",
          domain: "funding",
          severity: "info",
          blocking: false,
          message: "未找到融资来源。"
        }
      ]
    },
    conflicts: [{ domain: "funding", claimIds: ["c"] }]
  });
  assert.match(markdown, /需要人工核验/);
  assert.match(markdown, /下列提示不会阻止报告文件交付/);
  assert.match(markdown, /严重｜公司身份：目标公司实体存在歧义/);
  assert.doesNotMatch(markdown, /未找到融资来源/);
  assert.match(markdown, /来源冲突/);
  assert.doesNotMatch(markdown, /\[media\]/);
  assert.match(markdown, /公开来源/);
  assert.match(markdown, /PDF 未提及/);
  assert.match(markdown, /提供产品 A \[S1\]/);
  assert.match(markdown, /> 本节来源：\[S1\]；核验：1 项未独立核实/);
  assert.match(markdown, /> \[S1\] · 来源 0 · 用户 PDF · 引用页：第 1 页 · 核验：2 项未独立核实/);
  assert.doesNotMatch(markdown, /\n  - 来源：|\n  - 核实状态：/);
  assert.doesNotMatch(markdown, /> 来源说明：本节部分信息/);
  assert.doesNotMatch(markdown, /材料称：|公司相关材料称：/);

  assert.equal((await createMeetingSumPdfService().renderReportPdf({})).ok, false);
  assert.equal((await createMeetingSumPdfService({
    pdfRenderer: async () => Buffer.from("bad")
  }).renderReportPdf({ companyName: "A/B" })).ok, false);
  assert.equal((await createMeetingSumPdfService({
    pdfRenderer: async () => {
      throw new Error("render failed");
    }
  }).renderReportPdf({ companyName: "A" })).error, "render failed");
});
