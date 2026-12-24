const assert = require("node:assert/strict");
const test = require("node:test");

const {
  classifyCompanyFieldFailureStatus,
  classifyCompanyFieldResultStatus,
  createProfileSectionTraceService,
  summarizeUsCompanyTraceSections
} = require("../us-company/profile-section-trace-service.js");

test("US profile section trace service records gated trace payload", async () => {
  const events = [];
  const service = createProfileSectionTraceService({
    getRuntimeEnvValue: (key) => ({
      WIKI_INGEST_SECTION_TRACE: "1",
      WIKI_INGEST_SECTION_TRACE_TITLE: "Acme"
    })[key] || "",
    createAuditRecorder: (appendAuditEvent) => ({
      record: (type, detail) => appendAuditEvent(type, detail)
    })
  });

  await service.traceUsCompanySectionState("field-generated", {
    title: "Acme AI",
    field: "公司定位",
    fieldStatus: "done",
    summary: "Acme 是企业 AI 公司。",
    sections: {
      公司定位: "Acme 面向企业客户提供 AI 工作流平台。",
      风险与问题: "当前来源未找到相关可确认信息。"
    },
    companyIntroData: { basicInfo: { 公司名称: "Acme AI", CEO: "Jane Doe" } },
    formattedSections: { 本轮融资: { kind: "financingData", rounds: [] } },
    appendAuditEvent: async (type, detail) => events.push({ type, detail })
  });

  assert.equal(events.length, 1);
  assert.equal(events[0].type, "us_company.section_trace");
  assert.equal(events[0].detail.sections.公司定位.text, true);
  assert.equal(events[0].detail.sections.风险与问题.missing, true);
  assert.equal(events[0].detail.companyIntroData.basicInfo.ceo, "Jane Doe");
  assert.equal(events[0].detail.formattedSections.本轮融资.kind, "financingData");
});

test("US profile section trace service respects disabled and title filters", async () => {
  const events = [];
  const service = createProfileSectionTraceService({
    getRuntimeEnvValue: (key) => ({
      WIKI_INGEST_SECTION_TRACE: "1",
      WIKI_INGEST_SECTION_TRACE_TITLE: "Target"
    })[key] || "",
    createAuditRecorder: (appendAuditEvent) => ({
      record: (type, detail) => appendAuditEvent(type, detail)
    })
  });

  await service.traceUsCompanySectionState("field-generated", {
    title: "Other",
    appendAuditEvent: async (type, detail) => events.push({ type, detail })
  });

  assert.equal(events.length, 0);
});

test("US profile section trace service classifies field statuses", () => {
  assert.equal(classifyCompanyFieldResultStatus({ preservedExisting: true }), "kept_existing");
  assert.equal(classifyCompanyFieldResultStatus({ finalValue: "内容" }), "done");
  assert.equal(classifyCompanyFieldResultStatus({ finalValue: "" }), "failed_no_evidence");
  assert.equal(classifyCompanyFieldFailureStatus(new Error("timeout after 10s")), "failed_timeout");
  assert.equal(classifyCompanyFieldFailureStatus(new Error("HTTP 500")), "failed_error");
});

test("US profile section trace summary keeps all core keys", () => {
  const summary = summarizeUsCompanyTraceSections({ 公司定位: "定位" });

  assert.equal(summary.公司定位.text, true);
  assert.equal(summary.经营进展.text, false);
});
