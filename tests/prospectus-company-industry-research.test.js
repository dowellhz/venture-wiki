"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  normalizeCompanyTimeline,
  normalizeIndustryResearch,
  buildCompanyTimelineMarkdown,
  buildIndustryResearchMarkdown
} = require("../industry-prospectus/prospectus-company-industry-research-service.js");
const { assembleProspectusStructuredSections } = require("../industry-prospectus/prospectus-structured-section-assembler.js");
const {
  buildValidProspectusReport,
  buildValidResearchDossier
} = require("./helpers/industry-prospectus-fixtures.js");

test("company timeline retains only milestones grounded in a prospectus page quote", () => {
  const timeline = normalizeCompanyTimeline([
    {
      date: "2024-06",
      category: "产品",
      event: "公司发布第一代产品",
      significance: "进入商业化阶段",
      prospectusPage: 2,
      evidenceQuote: "公司 发布第一代产品"
    },
    {
      date: "2025-01",
      category: "融资",
      event: "完成新一轮融资",
      prospectusPage: 3,
      evidenceQuote: "材料中不存在的原文"
    }
  ], [
    { page: 2, text: "2024年6月，公司发布第一代产品，并开始客户验证。" },
    { page: 3, text: "本页为其他事项。" }
  ]);

  assert.equal(timeline.length, 1);
  assert.equal(timeline[0].event, "公司发布第一代产品");
  assert.equal(timeline[0].prospectusPage, 2);
  assert.match(buildCompanyTimelineMarkdown(timeline), /Page 2/u);
});

test("company timeline accepts registered external evidence when the prospectus is incomplete", () => {
  const timeline = normalizeCompanyTimeline([
    {
      date: "2026-06",
      category: "商业化",
      event: "公司官网宣布产品进入规模交付",
      significance: "补充招股书截止日后的经营进展",
      evidenceIds: ["external_1", "invented"]
    },
    {
      date: "2026-07",
      category: "合作",
      event: "无来源支持的合作"
    }
  ], [], new Set(["external_1"]));

  assert.equal(timeline.length, 1);
  assert.deepEqual(timeline[0].evidenceIds, ["external_1"]);
  assert.match(buildCompanyTimelineMarkdown(timeline), /external_1/u);
});

test("industry research requires a page quote or a registered external evidence id", () => {
  const research = normalizeIndustryResearch([
    {
      dimension: "market_size",
      finding: "市场规模持续增长",
      prospectusPage: 4,
      evidenceQuote: "市场规模持续增长"
    },
    {
      dimension: "competition",
      finding: "独立研究显示竞争分散",
      evidenceIds: ["external_1", "invented"]
    },
    {
      dimension: "risk",
      finding: "没有任何来源支持的风险结论"
    }
  ], [
    { page: 4, text: "报告期内，目标市场规模持续增长。" }
  ], new Set(["external_1"]));

  assert.equal(research.length, 2);
  assert.deepEqual(research[1].evidenceIds, ["external_1"]);
  assert.match(buildIndustryResearchMarkdown(research), /市场规模与增速/u);
  assert.match(buildIndustryResearchMarkdown(research), /external_1/u);
});

test("structured assembler inserts evidence-backed company and industry blocks once", () => {
  const report = buildValidProspectusReport()
    .replace("## 公司发展历程", "")
    .replace("## 所在行业研究", "");
  const dossier = buildValidResearchDossier();

  const assembled = assembleProspectusStructuredSections(report, { researchDossier: dossier });
  const repeated = assembleProspectusStructuredSections(assembled.report, { researchDossier: dossier });

  assert.deepEqual(assembled.findings, []);
  assert.deepEqual(assembled.insertedBlocks.filter((key) => ["company_timeline", "industry_research"].includes(key)).sort(), [
    "company_timeline",
    "industry_research"
  ]);
  assert.match(assembled.report, /## 公司发展历程\n/u);
  assert.match(assembled.report, /\| 时间 \| 类别 \| 关键事件 \|/u);
  assert.match(assembled.report, /## 所在行业研究\n/u);
  assert.match(assembled.report, /\| 研究维度 \| 结论 \|/u);
  assert.equal(repeated.changed, false);
  assert.equal(repeated.report, assembled.report);
});
