"use strict";
const { assertTextFragment } = require("./helpers/text-assertions.js");

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildMeetingPrepDeepResearchPrompt,
  buildResearchSeeds,
  createMeetingPrepDeepResearchService
} = require("../meeting-prep/meeting-prep-deep-research-service.js");

const REQUEST = {
  companyName: "RedX",
  subjectName: "RedX",
  attendeeNames: ["刘童璇"],
  focusTopics: ["xLLM", "商业开发"],
  knownFacts: ["刘童璇是创始人", "公司基于 xLLM 做商业开发"],
  purpose: "intro"
};

test("meeting prep deep research keeps every user seed independently searchable", () => {
  assert.deepEqual(buildResearchSeeds(REQUEST), [
    "RedX",
    "刘童璇",
    "xLLM",
    "商业开发",
    "刘童璇是创始人",
    "公司基于 xLLM 做商业开发"
  ]);
  const prompt = buildMeetingPrepDeepResearchPrompt(REQUEST);
  assert.match(prompt, /每个种子分别独立检索/);
  assert.match(prompt, /搜不到公司时不得停止/);
  assert.match(prompt, /同名候选，待用户判定/);
  assert.match(prompt, /不等于「未找到此人的公开信息」/);
  assert.match(prompt, /动态改写下一轮关键词/);
  assert.match(prompt, /xLLM/);
  assert.match(prompt, /研究路径与关键词演化/);
  assert.match(prompt, /市场定义、规模与增长驱动/);
  assert.match(prompt, /竞争格局与可比公司/);
  assert.match(prompt, /统计口径/);
  assert.match(prompt, /会面目的：初次了解/);
  assert.doesNotMatch(prompt, /会面目的：intro|Intro Meeting|agentic research/i);
});

test("meeting prep deep research receives discovered URLs and internal knowledge as starting evidence", () => {
  const prompt = buildMeetingPrepDeepResearchPrompt(REQUEST, {
    resources: [{
      title: "xLLM GitHub",
      url: "https://github.com/xLLM-AI/xllm",
      excerpt: "xLLM is an inference engine."
    }]
  }, {
    leadership: [{ title: "刘童璇", summary: "内部人物线索" }]
  }, [{
    previousUpdatedAt: "2026-07-19T00:00:00.000Z",
    researchReportMarkdown: "# 旧报告\nxLLM Technical Report 的第一作者为 Tongxuan Liu。"
  }]);
  assertTextFragment(prompt, "https://github.com/xLLM-AI/xllm");
  assert.match(prompt, /xLLM is an inference engine/);
  assert.match(prompt, /内部人物线索/);
  assert.match(prompt, /xLLM Technical Report 的第一作者/);
  assert.match(prompt, /新旧报告结论冲突/);
  assert.match(prompt, /资源包不是搜索边界/);
});

test("meeting prep deep research treats uploaded supplemental material claims as verification targets", () => {
  const prompt = buildMeetingPrepDeepResearchPrompt({
    ...REQUEST,
    supplementalMaterials: [{
      filename: "RedX BP.pptx",
      text: "ARR 已达到 5000 万元，客户包括 Acme。",
      engine: "docling"
    }]
  });

  assert.match(prompt, /RedX BP\.pptx/);
  assert.match(prompt, /ARR 已达到 5000 万元/);
  assert.match(prompt, /未经公开核实/);
  assert.match(prompt, /不得用材料自证/);
  assert.match(prompt, /已核实.*与公开资料冲突.*公开资料不足.*分析推断/);
});

test("meeting prep deep research returns a cited agent report", async () => {
  const calls = [];
  const progress = [];
  const service = createMeetingPrepDeepResearchService({
    now: () => "2026-07-20T00:00:00.000Z",
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async (input) => {
        calls.push(input);
        input.onHeartbeat({
          status: "researching",
          threadId: "thread_1",
          progress: { phase: "search_web", researchNotes: 2, discoveredSources: 3 }
        });
        return {
          report: "# 执行摘要\nxLLM 有公开研究。",
          threadId: "thread_1",
          assistantId: "researcher",
          completion: { finishReason: "stop", outputTokens: 1200, truncated: false },
          sources: [{ url: "https://example.com/xllm", title: "xLLM" }]
        };
      }
    }
  });
  const result = await service.research({
    request: REQUEST,
    onProgress: (event) => progress.push(event),
    resourceBundle: {
      resources: [{
        title: "xLLM GitHub",
        url: "https://github.com/xLLM-AI/xllm",
        excerpt: "xLLM is an inference engine."
      }]
    }
  });
  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(result.value.threadId, "thread_1");
  assert.equal(result.value.sources[0].sourceType, "open_deep_research");
  assert.equal(result.value.researchProgress.discoveredSources, 3);
  assert.equal(result.value.completion.finishReason, "stop");
  assertTextFragment(calls[0].prompt, "github.com/xLLM-AI/xllm");
  assert.equal(calls[0].heartbeatMs, 15_000);
  assert.equal(progress[0].stage, "deep-research");
  assert.match(progress[0].message, /2 组研究笔记/);
});

test("meeting prep deep research retries a transient fetch failure", async () => {
  let attempts = 0;
  const progress = [];
  const service = createMeetingPrepDeepResearchService({
    retryOptions: { maxAttempts: 3, baseDelayMs: 0 },
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async () => {
        attempts += 1;
        if (attempts < 3) throw new Error("fetch failed");
        return {
          report: "# 执行摘要\n已恢复。",
          sources: []
        };
      }
    }
  });

  const result = await service.research({
    request: REQUEST,
    onProgress: (event) => progress.push(event)
  });

  assert.equal(result.ok, true);
  assert.equal(attempts, 3);
  assert.deepEqual(progress.filter((event) => event.status === "retrying")
    .map((event) => event.message), [
    "深度研究连接失败，正在自动进行第 2/3 次尝试。",
    "深度研究连接失败，正在自动进行第 3/3 次尝试。"
  ]);
});
