"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { testEnv } = require("./helpers/env.js");
const { traceApprovalSectionState } = require("../entry/entry-approval-section-trace-service.js");
const { buildCurrentEntrySource, emitEntryDraftFieldUpdateEvents } = require("../entry/entry-regeneration-progress-service.js");
const { buildTraceDraftSnapshot } = require("../entry/entry-workflow-trace-snapshot.js");

async function withTestEnv(values, action) {
  const previous = Object.fromEntries(Object.keys(values).map((key) => [key, testEnv[key]]));
  try {
    for (const [key, value] of Object.entries(values)) testEnv[key] = value;
    return await action();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete testEnv[key];
      else testEnv[key] = value;
    }
  }
}

test("approval section trace honors switches, types and title filters", async () => {
  const audits = [];
  const appendAuditEvent = async (type, detail) => audits.push({ type, detail });
  await withTestEnv({ WIKI_INGEST_SECTION_TRACE: "0" }, () => traceApprovalSectionState("skip", { appendAuditEvent }));
  await withTestEnv({ WIKI_INGEST_SECTION_TRACE: "1" }, () => traceApprovalSectionState("skip", { entry: { type: "人物" }, appendAuditEvent }));
  await withTestEnv({ WIKI_INGEST_SECTION_TRACE: "1", WIKI_INGEST_SECTION_TRACE_TITLE: "Target" }, () => (
    traceApprovalSectionState("skip", { draft: { type: "公司", title: "Other" }, appendAuditEvent })
  ));
  assert.equal(audits.length, 0);
});

test("approval section trace records normalized previews, missing fields and financing", async () => {
  const audits = [];
  await withTestEnv({ WIKI_INGEST_SECTION_TRACE: "1", WIKI_INGEST_SECTION_TRACE_TITLE: "Acme" }, () => (
    traceApprovalSectionState("publish", {
      actor: "admin", draft: { id: "draft-1", title: "Acme", type: "公司" },
      entry: {
        id: "entry-1", title: "Acme", type: "公司", summary: "摘要", companyIntro: "介绍",
        companyIntroData: {
          basicInfo: { companyName: "Acme", industry: "AI", ceo: "Alice", foundedYear: "2020" },
          financing: { content: "完成融资", rounds: [{ date: "2026", round: "A", amount: "$1m" }] }
        },
        sections: { CEO: "暂无相关可确认信息。", 核心业务: "企业软件" }
      },
      appendAuditEvent: async (type, detail) => audits.push({ type, detail })
    })
  ));
  assert.equal(audits[0].type, "ingest.section_trace");
  assert.equal(audits[0].detail.fields.CEO.missing, true);
  assert.equal(audits[0].detail.fields.核心业务.present, true);
  assert.equal(audits[0].detail.companyIntroData.financing.roundCount, 1);
});

test("approval section trace covers content fallbacks, empty values and audit failures", async () => {
  const audits = [];
  await withTestEnv({ WIKI_INGEST_SECTION_TRACE: "1", WIKI_INGEST_SECTION_TRACE_TITLE: "" }, async () => {
    await traceApprovalSectionState("prepare", {
      draft: { id: "draft-2", title: "Fallback", type: "公司", summary: "draft summary", companyIntro: "draft intro" },
      content: {
        title: "Content Co", type: "公司", summary: " content summary ", companyIntro: " content intro ",
        companyIntroData: {
          basicInfo: { 公司名称: "内容公司", 所属行业: "软件", CEO: "Bob", 成立时间: "2024" },
          financing: { content: " ", rounds: [null, { investors: ["Alice"], valuation: "1 亿美元" }, {}, {}] }
        },
        sections: { CEO: "需人工核验。", 创始团队: "当前来源未找到与「创始团队」相关的可确认信息，需补充材料或人工核验。", 观点: "有明确事实" }
      },
      appendAuditEvent: async (type, detail) => audits.push({ type, detail })
    });
    await traceApprovalSectionState("audit-error", {
      draft: { type: "公司" },
      appendAuditEvent: async () => { throw new Error("audit unavailable"); }
    });
  });
  const detail = audits[0].detail;
  assert.equal(detail.title, "Content Co");
  assert.equal(detail.companyIntroData.basicInfo.companyName, "内容公司");
  assert.equal(detail.companyIntroData.financing.hasContent, false);
  assert.equal(detail.companyIntroData.financing.roundCount, 4);
  assert.equal(detail.companyIntroData.financing.roundsPreview[0].date, "");
  assert.equal(detail.fields.CEO.missing, true);
  assert.equal(detail.fields.创始团队.missing, true);
  assert.equal(detail.fields.观点.missing, false);
  assert.equal(detail.fields.公司简介.present, false);
});

test("regeneration progress builds source snapshots and emits nonempty fields", () => {
  const entry = { id: "entry-1", title: "Acme", type: "公司", summary: "old", companyIntro: "old intro", sections: { CEO: "Old" } };
  const source = buildCurrentEntrySource(entry, { id: () => "source-1", now: () => "now", cleanText: (value) => value.trim() });
  assert.equal(source.id, "source-1");
  assert.match(source.parsedText, /## CEO/);
  const events = [];
  emitEntryDraftFieldUpdateEvents(entry, { title: "Acme", summary: "new", companyIntro: "", sections: { CEO: "New", 风险: "" } }, {
    reportProgress: (event) => events.push(event)
  });
  assert.deepEqual(events.map(({ field }) => field), ["摘要", "CEO"]);
  emitEntryDraftFieldUpdateEvents(null, {}, { reportProgress() {} });
  emitEntryDraftFieldUpdateEvents(entry, {}, {});
});

test("workflow trace snapshot uses stable empty defaults", () => {
  assert.deepEqual(buildTraceDraftSnapshot(), { id: "", title: "", type: "", summary: "", companyIntro: "", companyIntroData: {}, sections: {} });
  assert.deepEqual(buildTraceDraftSnapshot({ id: "e", title: "Acme" }, "公司", {
    summary: "s", companyIntro: "i", companyIntroData: { basicInfo: {} }, selectedSections: { CEO: "Alice" }
  }), { id: "e", title: "Acme", type: "公司", summary: "s", companyIntro: "i", companyIntroData: { basicInfo: {} }, sections: { CEO: "Alice" } });
});
