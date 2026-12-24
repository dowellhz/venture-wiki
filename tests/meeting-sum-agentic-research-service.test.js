"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  buildMeetingSumAgenticResearchPrompt,
  createMeetingSumAgenticResearchService,
  hydrateAgenticSources,
  normalizeAgenticSources
} = require("../meeting-sum/meeting-sum-agentic-research-service.js");

const CONTEXT = {
  request: {
    requestedCompanyName: "无涯智远",
    focusTopics: ["核心技术", "融资历史"]
  },
  document: {
    pages: [
      { page: 1, text: "张牧涵为核心团队成员，首轮融资已完成。" },
      { page: 2, text: "核心技术为 IPL，材料声称单次更新耗时 0.3 秒。" }
    ]
  },
  documentAnalysis: {
    identity: {
      canonicalName: "无涯智远",
      legalName: "北京无涯智远科技有限公司",
      confidence: 0.55
    },
    technologies: [{
      name: "In-Parameter Learning",
      aliases: ["IPL"],
      technologyType: "inference_engine",
      comparisonTargets: ["MindIE", "SGLang"]
    }],
    claims: [{
      id: "pdf-tech-1",
      page: 2,
      domain: "technology",
      metric: "update_time",
      text: "单次参数更新耗时 0.3 秒"
    }]
  },
  researchPlan: {
    queries: [{ key: "q1", section: "technology", query: "无涯智远 IPL 论文" }]
  },
  research: {
    pages: [{
      title: "预检索线索",
      url: "https://search.example/hint",
      searchSummary: "可能相关"
    }]
  }
};

test("meeting-sum agentic prompt verifies AI-extracted PDF claims instead of reinterpreting instructions", () => {
  const prompt = buildMeetingSumAgenticResearchPrompt(CONTEXT);

  assert.match(prompt, /PDF 内容已经由上游 AI 结构化抽取/);
  assert.match(prompt, /\[pdf-tech-1\].*第2页.*technology.*指标：update_time/);
  assert.match(prompt, /单次参数更新耗时 0\.3 秒/);
  assert.match(prompt, /In-Parameter Learning.*IPL/);
  assert.match(prompt, /类型：inference_engine.*MindIE、SGLang/);
  assert.match(prompt, /多轮自主检索/);
  assert.match(prompt, /推理引擎行业情况/);
  assert.match(prompt, /同类公司商业模式/);
  assert.match(prompt, /开源商业化、软件许可、云服务\/API、私有化部署/);
  assert.match(prompt, /不得据此推断目标公司采用了相同模式/);
  assert.match(prompt, /沿创始团队、大学主页、论文原文、代码仓库、专利/);
  assert.match(prompt, /同名但行业和技术链路不符的主体必须排除/);
  assert.match(prompt, /不得补写材料和公开来源都没有的信息/);
  assert.match(prompt, /https:\/\/search\.example\/hint/);
});

test("meeting-sum agentic research discovers URLs then hydrates original article bodies", async () => {
  const calls = [];
  const progress = [];
  const service = createMeetingSumAgenticResearchService({
    now: () => "2026-07-29T00:00:00.000Z",
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async (input) => {
        calls.push(input);
        input.onHeartbeat({
          status: "researching",
          threadId: "thread-sum-1",
          progress: { phase: "search_web", researchNotes: 3, discoveredSources: 2 }
        });
        return {
          report: "# 实体身份核验\n已发现公司和论文来源。",
          threadId: "thread-sum-1",
          completion: { finishReason: "stop" },
          sources: [
            { url: "https://pku.example/zhang", title: "张牧涵主页" },
            { url: "https://paper.example/ipl", title: "IPL Paper" }
          ]
        };
      }
    },
    pageFetcher: async (url) => ({
      url,
      title: url.includes("pku") ? "张牧涵主页" : "IPL Paper",
      text: `${url} 的原始文章正文。`.repeat(30),
      extractionEngine: "mock"
    })
  });

  const result = await service.research({
    ...CONTEXT,
    checkpoint: async () => {},
    checkpointData: { openDeepResearch: { threadId: "resume-thread" } },
    onProgress: (event) => progress.push(event)
  });

  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].resume.threadId, "resume-thread");
  assert.equal(result.value.discoveredSourceCount, 2);
  assert.equal(result.value.hydratedSourceCount, 2);
  assert.equal(result.value.pages.every((page) => page.bodyAvailable), true);
  assert.equal(result.value.pages.every((page) => page.text.includes("原始文章正文")), true);
  assert.ok(progress.some((event) => event.stage === "agentic-research"));
  assert.ok(progress.some((event) => event.stage === "agentic-source-hydration"));
});

test("meeting-sum agentic hydration does not treat an unverified search excerpt as article body", async () => {
  const pages = await hydrateAgenticSources([{
    url: "https://blocked.example/article",
    title: "Blocked",
    searchSummary: "很长的搜索摘要".repeat(100)
  }], {
    pageFetcher: async () => ({ text: "" }),
    now: () => "2026-07-29T00:00:00.000Z"
  });

  assert.equal(pages.length, 1);
  assert.equal(pages[0].bodyAvailable, false);
  assert.equal(pages[0].text, "");
});

test("meeting-sum agentic service degrades safely when ODR or article hydration is unavailable", async () => {
  const disabled = createMeetingSumAgenticResearchService();
  assert.equal(disabled.isEnabled(), false);
  assert.equal((await disabled.research(CONTEXT)).ok, false);

  const failed = createMeetingSumAgenticResearchService({
    retryOptions: { maxAttempts: 1, baseDelayMs: 0 },
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async () => {
        throw new Error("HTTP 401");
      }
    }
  });
  assert.equal((await failed.research(CONTEXT)).ok, false);

  const pages = await hydrateAgenticSources([{
    url: "https://broken.example/article",
    title: ""
  }], {
    pageFetcher: async () => {
      throw new Error("blocked");
    },
    now: () => "2026-07-29T00:00:00.000Z"
  });
  assert.equal(pages[0].bodyAvailable, false);
  assert.deepEqual(await hydrateAgenticSources([], {}), []);
});

test("meeting-sum agentic source normalization rejects invalid URLs and deduplicates discoveries", () => {
  const sources = normalizeAgenticSources([
    { url: "javascript:alert(1)", title: "bad" },
    { url: "not a url", title: "malformed" },
    {
      sourceUrl: "https://paper.example/ipl",
      title: "IPL",
      sourceName: "Conference",
      summary: "paper summary"
    },
    { url: "https://paper.example/ipl", title: "duplicate" }
  ], "2026-07-29T00:00:00.000Z");

  assert.equal(sources.length, 1);
  assert.equal(sources[0].publisher, "Conference");
  assert.equal(sources[0].searchSummary, "paper summary");
  const sparsePrompt = buildMeetingSumAgenticResearchPrompt({
    document: {},
    documentAnalysis: {},
    researchPlan: {},
    research: {}
  });
  assert.match(sparsePrompt, /未抽取到结构化声明/);
  assert.match(sparsePrompt, /未识别到技术名称/);
  assert.match(sparsePrompt, /PDF 无可用正文/);
});
