"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { traceRebuiltUsCompanySectionState } = require("../us-company/profile-rebuild-trace.js");

function withTraceEnv(values, action) {
  return action((stage, company, options) => traceRebuiltUsCompanySectionState(stage, company, {
    ...options, readRuntimeEnv: key => values[key]
  }));
}

test("US profile rebuild trace honors disabled, missing audit and title filter paths", async () => {
  const audits = [];
  await withTraceEnv({ WIKI_INGEST_SECTION_TRACE: "0" }, trace => trace("skip", { title: "Acme" }, { appendAuditEvent: async (...args) => audits.push(args) }));
  await withTraceEnv({ WIKI_INGEST_SECTION_TRACE: "1" }, trace => trace("skip", { title: "Acme" }));
  await withTraceEnv({ WIKI_INGEST_SECTION_TRACE: "1", WIKI_INGEST_SECTION_TRACE_TITLE: "Target" }, trace => trace("skip", { title: "Other" }, { appendAuditEvent: async (...args) => audits.push(args) }));
  assert.equal(audits.length, 0);
});

test("US profile rebuild trace summarizes aliases, structured sections and missing content", async () => {
  const audits = [];
  await withTraceEnv({ WIKI_INGEST_SECTION_TRACE: "1", WIKI_INGEST_SECTION_TRACE_TITLE: "Acme" }, trace => (
    trace("rebuilt", {
      nameEn: "Acme AI", summary: "Summary",
      companyIntroData: { basicInfo: { companyName: "Acme AI", ceo: "Alice", founded: "2020", website: "https://acme.test" } },
      formattedSections: { 本轮融资: { kind: "financingData", rounds: [] }, 空值: null },
      sections: { CEO: "Alice", 风险与问题: "当前来源未找到相关可确认信息", 经营进展: "发布产品" }
    }, { appendAuditEvent: async (type, detail) => audits.push({ type, detail }) })
  ));
  assert.equal(audits[0].type, "us_company.section_trace");
  assert.equal(audits[0].detail.companyIntroData.hasData, true);
  assert.equal(audits[0].detail.companyIntroData.basicInfo.ceo, "Alice");
  assert.equal(audits[0].detail.formattedSections.本轮融资.hasData, true);
  assert.equal(audits[0].detail.formattedSections.空值.hasData, false);
  assert.equal(audits[0].detail.sections.CEO.text, true);
  assert.equal(audits[0].detail.sections.风险与问题.missing, true);
  assert.equal(audits[0].detail.sections.观点.text, false);
});

test("US profile rebuild trace supports Chinese basic-info keys and empty data", async () => {
  const audits = [];
  await withTraceEnv({ WIKI_INGEST_SECTION_TRACE: "1", WIKI_INGEST_SECTION_TRACE_TITLE: "" }, trace => (
    trace("empty", {
      companyName: "公司", companyIntroData: { basicInfo: { 公司名称: "公司", CEO: "张三", 成立时间: "2021", "官网 / 产品链接": "https://company.test" } }
    }, { appendAuditEvent: async (_type, detail) => audits.push(detail) })
  ));
  assert.equal(audits[0].companyIntroData.basicInfo.companyName, "公司");
  assert.equal(audits[0].companyIntroData.basicInfo.founded, "2021");
  assert.equal(audits[0].sections.公司简介.length, 0);
});
