"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { createLegalRequirementGapService } = require("../legal-document/legal-requirement-gap-service.js");
const { createLegalWebEvidenceService, isAuthoritativePage, isTrustedFactualPage } = require("../legal-document/legal-web-evidence-service.js");

test("legal requirement gap service generates targeted US AI investment supplement queries", () => {
  const service = createLegalRequirementGapService();
  const result = service.analyze({
    question: "美元基金投资中国 AI 公司有哪些限制？",
    files: [{ jurisdiction: "us" }],
    hits: [{ text: "A U.S. person may undertake a covered transaction involving a country of concern." }]
  });

  assert.equal(result.covered.some((item) => item.key === "us-person"), true);
  assert.equal(result.missing.some((item) => item.key === "notifiable-transaction"), true);
  assert.equal(result.queries.some((item) => /notifiable transaction/.test(item.query)), true);
  assert.equal(result.queries.every((item) => item.purpose.includes("补齐法律判断要件")), true);
});

test("legal requirement gap service supplements factual subject queries even when legal elements are covered", () => {
  const service = createLegalRequirementGapService();
  const result = service.analyze({
    question: "美元基金投资宇树科技会有啥具体的问题",
    files: [{ jurisdiction: "us" }],
    hits: [{
      text: [
        "U.S. person",
        "covered foreign person",
        "country of concern China",
        "covered transaction",
        "covered activity artificial intelligence systems",
        "notifiable transaction notification",
        "prohibited transaction",
        "excepted transaction exception"
      ].join(" ")
    }]
  });

  assert.deepEqual(result.missing, []);
  assert.deepEqual(result.factualSubjects, ["宇树科技"]);
  assert.equal(result.queries.some((item) => item.key.startsWith("fact-subject-") && /宇树科技/.test(item.query)), true);
});

test("legal web evidence service keeps authoritative pages as W evidence", async () => {
  const service = createLegalWebEvidenceService({
    now: () => "2026-07-10T00:00:00.000Z",
    crawlerService: {
      fetchConfiguredSearchInfo: async (subject, queries) => {
        assert.match(subject, /美国法律要求补搜/);
        assert.ok(queries.length > 0);
        return {
          providers: ["Chromium Search"],
          pages: [
            {
              url: "https://www.ecfr.gov/current/title-31/subtitle-B/chapter-VIII/part-850",
              title: "31 CFR Part 850",
              rawText: "A notifiable transaction involving covered artificial intelligence systems may require notification.",
              query: queries[0].query
            },
            {
              url: "https://example.com/blog",
              title: "Blog",
              rawText: "untrusted source"
            }
          ]
        };
      }
    }
  });
  const result = await service.collect({
    question: "美元基金投资中国 AI 公司有哪些限制？",
    files: [{ jurisdiction: "us" }],
    hits: [{ text: "A U.S. person may undertake a covered transaction." }]
  });

  assert.equal(result.hits.length, 1);
  assert.equal(result.hits[0].sourceType, "web");
  assert.equal(new URL(result.hits[0].url).hostname, "www.ecfr.gov");
  assert.equal(result.trace.webSearchStatus, "searched");
  assert.equal(result.trace.webAuthoritativePageCount, 1);
});

test("legal web evidence service searches factual subject pages when legal gaps are covered", async () => {
  const service = createLegalWebEvidenceService({
    now: () => "2026-07-10T00:00:00.000Z",
    crawlerService: {
      fetchConfiguredSearchInfo: async (subject, queries) => {
        assert.match(subject, /美国法律要求补搜/);
        assert.equal(queries.some((item) => item.key.startsWith("fact-subject-") && /宇树科技/.test(item.query)), true);
        return {
          providers: ["Chromium Search"],
          pages: [
            {
              url: "https://www.unitree.com/about",
              title: "宇树科技 Unitree Robotics",
              rawText: "宇树科技 Unitree Robotics develops robots and artificial intelligence products.",
              query: queries[0].query
            },
            {
              url: "https://example.com/unitree",
              title: "宇树科技 blog",
              rawText: "low trust page"
            }
          ]
        };
      }
    }
  });
  const result = await service.collect({
    question: "美元基金投资宇树科技会有啥具体的问题",
    files: [{ jurisdiction: "us" }],
    hits: [{
      text: "U.S. person covered foreign person country of concern covered transaction covered activity AI system notifiable transaction prohibited transaction excepted transaction"
    }]
  });

  assert.equal(result.trace.webSearchStatus, "searched");
  assert.equal(result.trace.webQueryCount, 1);
  assert.equal(result.trace.webTrustedPageCount, 1);
  assert.equal(result.trace.webAuthoritativePageCount, 0);
  assert.equal(result.hits.length, 1);
  assert.equal(result.hits[0].url, "https://www.unitree.com/about");
});

test("legal web evidence authority filter rejects ordinary pages", () => {
  assert.equal(isAuthoritativePage({ url: "https://www.treasury.gov/news" }), true);
  assert.equal(isAuthoritativePage({ url: "https://example.com/legal-news" }), false);
  assert.equal(isTrustedFactualPage({ url: "https://www.unitree.com", title: "宇树科技 Unitree Robotics" }, ["宇树科技"]), true);
  assert.equal(isTrustedFactualPage({ url: "https://example.com/unitree", title: "宇树科技 blog" }, ["宇树科技"]), false);
});
