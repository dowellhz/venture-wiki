"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildResourceCoverage,
  buildMeetingPrepResourceQueries,
  createMeetingPrepResourceCollectorService
} = require("../meeting-prep/meeting-prep-resource-collector-service.js");

const REQUEST = {
  companyName: "RedX",
  attendeeNames: ["刘童璇"],
  focusTopics: ["xLLM", "商业开发"],
  knownFacts: ["刘童璇是创始人"]
};

test("meeting prep resource queries search company people topics and facts independently", () => {
  const queries = buildMeetingPrepResourceQueries(REQUEST);
  assert.ok(queries.some((item) => item.query.startsWith("RedX ")));
  assert.ok(queries.some((item) => item.query.startsWith("刘童璇 ")));
  assert.ok(queries.some((item) => item.query.startsWith("xLLM ")));
  assert.ok(queries.some((item) => item.query.startsWith("商业开发 ")));
  assert.ok(queries.some((item) => item.query === "刘童璇是创始人"));
  assert.ok(queries.length <= 18);
  assert.ok(queries.slice(0, 5).some((item) => item.query.startsWith("xLLM ")));
});

test("meeting prep resource queries give every requested person an independent candidate search", () => {
  const attendeeNames = ["陈思衡", "张林峰", "黄欣", "鄂维南", "陈锟", "韩景涛"];
  const queries = buildMeetingPrepResourceQueries({
    companyName: "无尽前沿",
    attendeeNames,
    focusTopics: ["RSI"]
  });

  for (const name of attendeeNames) {
    assert.ok(
      queries.some((item) => item.section === `leadership:${name}` && item.query.startsWith(`${name} `)),
      `${name} should have an independent identity candidate query`
    );
  }
  assert.ok(queries.length <= 18);
});

test("meeting prep resource coverage ignores an ambiguous company-name-only result", () => {
  assert.deepEqual(buildResourceCoverage(REQUEST, [{
    title: "Redx Pharma",
    url: "https://example.com/redx-pharma",
    excerpt: "英国药物研发公司"
  }]), {
    seeds: ["刘童璇", "xLLM", "商业开发"],
    coveredSeeds: [],
    uncoveredSeeds: ["刘童璇", "xLLM", "商业开发"]
  });
});

test("meeting prep resource coverage includes people discovered from uploaded material", () => {
  assert.deepEqual(buildResourceCoverage({
    companyName: "无尽前沿",
    attendeeNames: []
  }, [{
    title: "Siheng Chen",
    url: "https://scholar.google.com/citations?user=W_Q33RMAAAAJ",
    excerpt: "陈思衡，上海交通大学副教授。"
  }], [{
    name: "陈思衡",
    aliases: ["Siheng Chen"]
  }, {
    name: "张林峰"
  }]), {
    seeds: ["陈思衡", "张林峰"],
    coveredSeeds: ["陈思衡"],
    uncoveredSeeds: ["张林峰"]
  });
});

test("meeting prep resource collector builds a bounded cited resource bundle", async () => {
  const calls = [];
  const service = createMeetingPrepResourceCollectorService({
    now: () => "2026-07-20T00:00:00.000Z",
    searchProvider: {
      collect: async (input) => {
        calls.push(input);
        return {
          pages: [
            {
              url: "https://www.espn.com/football/story/unrelated",
              title: "Portugal vs Spain",
              rawText: "Latest football scores and match commentary."
            },
            {
              url: "https://github.com/xLLM-AI/xllm",
              title: "xLLM",
              rawText: "xLLM 是大语言模型推理引擎。"
            },
            {
              url: "https://github.com/xLLM-AI/xllm",
              title: "duplicate"
            },
            {
              url: "https://example.com/liu",
              title: "刘童璇访谈",
              searchSummary: "介绍 xLLM 团队和项目背景。"
            }
          ]
        };
      }
    }
  });
  const result = await service.collect({ request: REQUEST, signal: null });
  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].subject, "RedX");
  assert.equal(result.value.resources.length, 2);
  assert.equal(result.value.sources.length, 2);
  assert.equal(result.value.claims.length, 0);
  assert.equal(result.value.resources[0].excerpt, "xLLM 是大语言模型推理引擎。");
  assert.deepEqual(result.value.coverage.coveredSeeds, ["刘童璇", "xLLM"]);
  assert.ok(result.value.resources.every((item) => !/^(?:[^.]+\.)*espn\.com$/i.test(new URL(item.url).hostname)));
});

test("meeting prep resource collector prioritizes and exposes person evidence", async () => {
  const personResource = {
    id: "person:official",
    url: "https://example.edu/profile",
    title: "刘童璇",
    excerpt: "刘童璇的官方履历",
    authority: { kind: "official_institution", level: "primary", score: 4 }
  };
  const service = createMeetingPrepResourceCollectorService({
    now: () => "2026-07-28T00:00:00.000Z",
    searchProvider: {
      collect: async () => ({
        pages: [{
          url: personResource.url,
          title: "重复网页",
          rawText: "一般搜索结果"
        }]
      })
    },
    personEvidenceService: {
      isEnabled: () => true,
      collect: async () => ({
        ok: true,
        value: {
          attempted: true,
          people: [{
            name: "刘童璇",
            authoritySourceIds: ["person:official"]
          }],
          rounds: [{
            stage: "initial",
            queries: [{
              query: "\"刘童璇\" 官方主页",
              section: "leadership:刘童璇"
            }]
          }],
          resources: [personResource],
          sources: [personResource],
          claims: [{ personName: "刘童璇" }]
        }
      })
    }
  });
  const result = await service.collect({ request: REQUEST });

  assert.equal(result.ok, true);
  assert.equal(result.value.resources.length, 1);
  assert.equal(result.value.resources[0].id, "person:official");
  assert.equal(result.value.personEvidence.enabled, true);
  assert.equal(result.value.personEvidence.resources, undefined);
  assert.equal(result.value.claims[0].personName, "刘童璇");
  assert.ok(result.value.queries.some((item) => item.query === "\"刘童璇\" 官方主页"));
});

test("meeting prep resource collector records person-search failure without discarding general research", async () => {
  const service = createMeetingPrepResourceCollectorService({
    searchProvider: {
      collect: async () => ({
        pages: [{
          url: "https://example.com/redx",
          title: "RedX 刘童璇",
          rawText: "xLLM 项目"
        }]
      })
    },
    personEvidenceService: {
      isEnabled: () => true,
      collect: async () => ({ ok: false, error: "person search unavailable" })
    }
  });
  const result = await service.collect({ request: REQUEST });

  assert.equal(result.ok, true);
  assert.equal(result.value.resources.length, 1);
  assert.equal(result.value.personEvidence.enabled, true);
  assert.equal(result.value.personEvidence.attempted, false);
  assert.deepEqual(result.value.personEvidence.requestedPeople, ["刘童璇"]);
  assert.equal(result.value.personEvidence.error, "person search unavailable");
});

test("meeting prep resource collector returns empty and provider-failure Results", async () => {
  const service = createMeetingPrepResourceCollectorService({
    searchProvider: {
      collect: async () => ({ ok: false, error: "general search unavailable" })
    }
  });
  const empty = await service.collect({ request: {} });
  assert.equal(empty.ok, true);
  assert.equal(empty.value.personEvidence.enabled, false);

  const failed = await service.collect({ request: REQUEST });
  assert.equal(failed.ok, false);
  assert.match(failed.error, /general search unavailable/);
});

test("meeting prep resource collector expands company-only person research from general pages", async () => {
  const personCalls = [];
  const service = createMeetingPrepResourceCollectorService({
    searchProvider: {
      collect: async () => ({
        pages: [{
          url: "https://example.com/company",
          title: "三项纪元创始团队",
          rawText: "余沛源负责技术研发。"
        }]
      })
    },
    personEvidenceService: {
      isEnabled: () => true,
      collect: async (context) => {
        personCalls.push(context);
        if (!context.discoveredPages) {
          return { ok: true, value: { people: [], rounds: [], resources: [], claims: [] } };
        }
        return {
          ok: true,
          value: {
            attempted: true,
            people: [{ name: "余沛源", authoritySourceIds: [] }],
            rounds: [],
            resources: [],
            claims: []
          }
        };
      }
    }
  });
  const result = await service.collect({
    request: { companyName: "三项纪元" }
  });

  assert.equal(result.ok, true);
  assert.equal(personCalls.length, 2);
  assert.match(personCalls[1].discoveredPages[0].excerpt, /余沛源/);
  assert.equal(result.value.personEvidence.people[0].name, "余沛源");
  assert.deepEqual(result.value.coverage.seeds, ["余沛源"]);
});

test("meeting prep resource collector does not repeat full person research when supplemental material exists", async () => {
  let personCalls = 0;
  const service = createMeetingPrepResourceCollectorService({
    searchProvider: {
      collect: async () => ({
        pages: [{
          url: "https://example.com/company",
          title: "精碳源团队",
          rawText: "材料提到的团队正在开发碳材料。"
        }]
      })
    },
    personEvidenceService: {
      isEnabled: () => true,
      collect: async () => {
        personCalls += 1;
        return { ok: true, value: { people: [], rounds: [], resources: [], claims: [] } };
      }
    }
  });

  const result = await service.collect({
    request: {
      companyName: "四川精碳源新材料科技有限公司",
      supplementalMaterials: [{ filename: "精碳源.pdf", text: "团队信息" }]
    }
  });

  assert.equal(result.ok, true);
  assert.equal(personCalls, 1);
});

test("meeting prep resource collector converts thrown provider errors to failed Results", async () => {
  const service = createMeetingPrepResourceCollectorService({
    searchProvider: {
      collect: async () => {
        throw new Error("provider crashed");
      }
    }
  });
  const result = await service.collect({ request: REQUEST });
  assert.equal(result.ok, false);
  assert.match(result.error, /provider crashed/);
});
