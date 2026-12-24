"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { __private } = require("../server/server-meeting-prep-runtime.js");

test("meeting prep public queries use people and topics when company name is unknown", () => {
  const request = {
    attendeeNames: ["刘童璇"],
    focusTopics: ["xLLM", "商业开发"],
    knownFacts: ["刘童璇是创始人"]
  };
  const companyQueries = __private.buildDomainQueries("company", "", request);
  const paperQueries = __private.buildDomainQueries("papers", "", request);
  assert.ok(companyQueries.some((item) => item.query.startsWith("刘童璇 ")));
  assert.ok(companyQueries.some((item) => item.query.includes("xLLM")));
  assert.ok(companyQueries.some((item) => item.query.includes("刘童璇是创始人")));
  assert.ok(paperQueries.some((item) => item.query.includes("论文")));
  assert.ok(companyQueries.every((item) => item.query.trim().length > 0));
  assert.ok(companyQueries.some((item) => item.query === "xLLM 公司 产品 商业模式"));
  assert.ok(paperQueries.some((item) => item.query === "xLLM 论文 paper arxiv GitHub"));
  assert.ok(companyQueries.some((item) => item.query === "商业开发 公司 产品 商业模式"));
});

test("meeting prep resource search adapter forwards the complete query plan", async () => {
  const calls = [];
  const provider = __private.createMeetingPrepResourceSearchProvider({
    fetchConfiguredSearchInfo: async (...args) => {
      calls.push(args);
      return { pages: [{ url: "https://example.com/xllm" }] };
    }
  });
  const queries = [{ key: "resource-1", section: "topic", query: "xLLM GitHub" }];
  const result = await provider.collect({ subject: "RedX", queries, signal: null });
  assert.equal(result.pages.length, 1);
  assert.equal(calls[0][0], "RedX");
  assert.equal(calls[0][1], queries);
  assert.equal(calls[0][2].minParsedTextLength, 160);
  assert.equal(calls[0][2].maxConcurrentQueries, 2);
  assert.equal(calls[0][2].maxSearchPages, 1);
  assert.equal(calls[0][2].queryLimit, 1);
  assert.equal(calls[0][2].includeStartupSites, true);
});

test("meeting prep person searches skip startup sites and preserve person metadata", async () => {
  const calls = [];
  const provider = __private.createMeetingPrepResourceSearchProvider({
    fetchConfiguredSearchInfo: async (...args) => {
      calls.push(args);
      return { pages: [] };
    }
  });
  const queries = [{
    key: "scholar",
    section: "leadership:陈思衡",
    query: "Siheng Chen Google Scholar",
    personName: "陈思衡",
    searchSubject: "Siheng Chen",
    intent: "scholar_identifier"
  }];

  await provider.collect({ subject: "无尽前沿", queries, signal: null });

  assert.equal(calls[0][0], "无尽前沿");
  assert.equal(calls[0][1][0].searchSubject, "Siheng Chen");
  assert.equal(calls[0][2].includeStartupSites, false);
  assert.equal(calls[0][2].maxSearchPages, 1);
});
