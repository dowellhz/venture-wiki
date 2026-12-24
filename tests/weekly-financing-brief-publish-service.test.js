"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  buildSummary,
  buildWeeklyFinancingBriefEntry,
  collectDigestEvents,
  linkWeeklyReportCompanies
} = require("../weekly-financing/weekly-financing-brief-publish-service.js");

test("weekly financing brief publish service builds entry metadata", () => {
  const financingGrowth = {
    schemaVersion: 1,
    period: "weekly",
    charts: [{ id: "weekly-event-count-growth", categories: ["07/01", "07/08"] }]
  };
  const reportCharts = { schemaVersion: 1, charts: [{ id: "round-event-count" }] };
  const entry = buildWeeklyFinancingBriefEntry({
    id: "weekly_financing_brief_2026-07-01_2026-07-07",
    from: "2026-07-01",
    to: "2026-07-07",
    report: "# 摘要\n本周融资活跃。\n# 详情\n正文",
    digest: {
      id: "digest_1",
      cnEvents: [{ id: "cn_1" }],
      overseasEvents: [{ id: "us_1" }],
      financingGrowth,
      reportCharts
    },
    result: { threadId: "thread_1", assistantId: "assistant_1" },
    args: {},
    now: "2026-07-08T00:00:00.000Z",
    repoRoot: "/repo",
    digestDir: "/repo/data/weekly-financing/2026-07-01_2026-07-07"
  });

  assert.equal(entry.type, "速递");
  assert.equal(entry.weeklyFinancing.eventCount, 2);
  assert.deepEqual(entry.financingGrowth, financingGrowth);
  assert.deepEqual(entry.reportCharts, reportCharts);
  assert.deepEqual(entry.weeklyFinancing.events, []);
  assert.equal(entry.weeklyFinancing.outputDir, "data/weekly-financing/2026-07-01_2026-07-07");
  assert.equal(entry.researchPlan.threadId, "thread_1");
  assert.match(entry.summary, /本周融资活跃/);
});

test("weekly financing brief publish service links digest and store companies", async () => {
  const report = "Alpha Health 和星河医疗完成新融资。[Alpha Health](https://example.com) 已有链接。";
  const digest = {
    overseasEvents: [{ id: "us_event", region: "OVERSEAS", companyName: "Alpha Health", entryId: "us_alpha" }],
    cnEvents: [{ id: "cn_event", region: "CN", companyName: "星河医疗", entryId: "entry_cn" }]
  };
  const linked = await linkWeeklyReportCompanies(report, digest, {
    readCompanyEntryRefs: async () => [{ id: "entry_cn", type: "公司", title: "星河医疗" }],
    readUsCompanyDirectoryRecords: async () => [{ id: "us_alpha", title: "Alpha Health" }]
  });

  assert.match(linked, /\[星河医疗\]\(\/\?view=wiki&entry=entry_cn&type=%E5%85%AC%E5%8F%B8\)/);
  assert.equal((linked.match(/\[Alpha Health\]\(/g) || []).length, 2);
  assert.doesNotMatch(linked, /\[\[Alpha Health\]/);
});

test("weekly financing brief links overseas-classified wiki entries to the wiki view", async () => {
  const digest = {
    overseasEvents: [{
      id: "corma_event",
      region: "OVERSEAS",
      companyName: "Corma",
      entryId: "entry_corma",
      companyRefType: "wiki_entry",
      companyRefId: "entry_corma"
    }]
  };

  const linked = await linkWeeklyReportCompanies("Corma 完成新融资。", digest, {});
  const entry = buildWeeklyFinancingBriefEntry({
    id: "weekly_corma",
    from: "2026-08-10",
    to: "2026-08-16",
    report: linked,
    digest
  });

  assert.match(linked, /\[Corma\]\(\/\?view=wiki&entry=entry_corma&type=%E5%85%AC%E5%8F%B8\)/);
  assert.deepEqual(entry.weeklyFinancing.events[0], {
    eventId: "corma_event",
    companyName: "Corma",
    companyRefType: "wiki_entry",
    companyRefId: "entry_corma",
    fundingEventRefType: "",
    fundingEventRefId: "",
    fundingRound: "",
    industryCategories: [],
    region: "OVERSEAS",
    sourceUrls: []
  });
});

test("weekly financing brief publish service dedupes digest event sources", () => {
  const events = collectDigestEvents({
    cnEvents: [{ id: "event_1", companyName: "星河医疗" }],
    keyCompanies: [{ id: "event_1", companyName: "星河医疗" }]
  });

  assert.equal(events.length, 1);
  assert.equal(buildSummary("", { summaryBullets: ["显式摘要"] }), "显式摘要");
});

test("weekly financing brief summary prefers the investor brief over generic digest bullets", () => {
  const summary = buildSummary([
    "# 本周投资简报",
    "**核心判断：** 推理成本正在成为应用公司毛利分化变量。",
    "# 市场温度计",
    "本周十起事件。"
  ].join("\n"), { summaryBullets: ["本周共跟踪十起事件。"] });

  assert.match(summary, /推理成本正在成为/);
  assert.doesNotMatch(summary, /本周共跟踪/);
});

test("weekly financing brief persists stable relation refs without parsing markdown", () => {
  const entry = buildWeeklyFinancingBriefEntry({
    id: "weekly_1",
    from: "2026-07-01",
    to: "2026-07-07",
    report: "正文",
    digest: {
      cnEvents: [{
        id: "cn_event_1",
        region: "CN",
        companyName: "星河医疗",
        entryId: "company_cn_1",
        sourceUrls: ["https://example.com/cn"]
      }],
      overseasEvents: [{
        id: "us_event_1",
        region: "OVERSEAS",
        companyName: "Acme AI",
        publishedUsCompanyId: "us_company_1",
        sourceUrl: "https://example.com/us"
      }]
    }
  });

  assert.deepEqual(entry.weeklyFinancing.events.map((event) => ({
    eventId: event.eventId,
    companyRefType: event.companyRefType,
    companyRefId: event.companyRefId,
    sourceUrls: event.sourceUrls
  })), [{
    eventId: "cn_event_1",
    companyRefType: "wiki_entry",
    companyRefId: "company_cn_1",
    sourceUrls: ["https://example.com/cn"]
  }, {
    eventId: "us_event_1",
    companyRefType: "us_company",
    companyRefId: "us_company_1",
    sourceUrls: ["https://example.com/us"]
  }]);
});

test("weekly financing brief drops untyped funding event references", () => {
  const entry = buildWeeklyFinancingBriefEntry({
    id: "weekly_1",
    from: "2026-07-01",
    to: "2026-07-07",
    report: "正文",
    digest: {
      overseasEvents: [{
        id: "us_event_1",
        region: "OVERSEAS",
        companyName: "Acme AI",
        fundingEventRefId: "event_without_type"
      }]
    }
  });

  assert.deepEqual(entry.weeklyFinancing.events, []);
});
