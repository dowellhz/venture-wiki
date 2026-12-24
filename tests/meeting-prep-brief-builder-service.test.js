"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createMeetingPrepBriefBuilderService,
  mergeGeneratedBrief,
  __private
} = require("../meeting-prep/meeting-prep-brief-builder-service.js");

test("meeting prep brief builder rejects generated source URLs that were not fetched", () => {
  const base = {
    sections: {
      sources: [{ id: "source-1", url: "https://verified.test/source" }]
    },
    claims: [],
    updateSuggestions: []
  };
  const result = mergeGeneratedBrief(base, {
    sections: {
      sources: [{ id: "fake", url: "https://fake.test/source" }]
    },
    claims: [{
      text: "已核实事实",
      sourceUrls: ["https://verified.test/source", "https://fake.test/source"]
    }]
  });
  assert.deepEqual(result.sections.sources, base.sections.sources);
  assert.deepEqual(result.claims[0].sourceIds, ["source-1"]);
});

test("meeting prep brief preserves the complete deep research report", async () => {
  const builder = createMeetingPrepBriefBuilderService({
    now: () => "2026-07-20T00:00:00.000Z"
  });
  const brief = await builder.buildBrief({
    request: {
      companyName: "RedX",
      subjectName: "RedX",
      meetingAt: "2026-07-20T00:00:00.000Z",
      purpose: "intro",
      attendeeNames: [],
      focusTopics: []
    },
    internalKnowledge: { company: { title: "RedX" } },
    researchMode: "agentic",
    research: {
      company: { title: "RedX" },
      deepResearch: {
        report: "# 执行摘要与核心结论\n\n完整研究正文。",
        threadId: "thread-1",
        assistantId: "researcher",
        completion: { finishReason: "stop", outputTokens: 1200, truncated: false }
      }
    },
    evidence: { sources: [], claims: [] },
    gaps: []
  });
  assert.match(brief.researchReportMarkdown, /完整研究正文/);
  assert.equal(brief.researchTrace.mode, "agentic");
  assert.equal(brief.researchTrace.threadId, "thread-1");
  assert.equal(brief.researchTrace.assistantId, "researcher");
  assert.equal(brief.researchTrace.completion.finishReason, "stop");
  assert.equal(brief.researchTrace.resourceCount, 0);
  assert.equal(brief.researchTrace.deepResearchProgress.discoveredSources, 0);
});

test("meeting prep brief retains complete research when optional synthesis times out", async () => {
  const builder = createMeetingPrepBriefBuilderService({
    now: () => "2026-08-04T00:00:00.000Z"
  });
  const timeout = new Error("结构化摘要请求超时");
  timeout.code = "ETIMEDOUT";
  const context = {
    request: {
      companyName: "精碳源",
      subjectName: "精碳源",
      meetingAt: "2026-08-04T00:00:00.000Z",
      purpose: "intro",
      attendeeNames: [],
      focusTopics: []
    },
    internalKnowledge: { company: { title: "精碳源" } },
    researchMode: "agentic",
    research: {
      company: { title: "精碳源" },
      deepResearch: {
        report: "# 执行摘要与核心结论\n\n完整研究正文。",
        threadId: "thread-timeout"
      }
    },
    evidence: { sources: [], claims: [] },
    gaps: []
  };
  const brief = await builder.buildBrief(context, {
    synthesize: async () => { throw timeout; }
  });

  assert.match(brief.researchReportMarkdown, /完整研究正文/);
  assert.equal(brief.researchTrace.synthesis.degraded, true);
  assert.equal(brief.researchTrace.synthesis.contentRetained, true);
  assert.match(brief.gaps[0].reason, /请求超时/);

  const repaired = await builder.repairBrief(context, brief, {
    synthesize: async () => { throw new Error("不应重复运行整份综合"); }
  }, [{ code: "supplemental_material_analysis_missing" }]);
  assert.equal(repaired, brief);
});

test("meeting prep brief replaces an English model summary with the Chinese ODR summary", () => {
  const base = {
    researchReportMarkdown: [
      "# RedX 会前研究",
      "## 执行摘要与核心结论",
      "RedX 尚未完成公开实体核验，核心技术线索指向 xLLM。",
      "## 公司、产品与商业模式",
      "正文"
    ].join("\n"),
    sections: { executiveSummary: "", sources: [] },
    claims: [],
    updateSuggestions: []
  };
  const result = mergeGeneratedBrief(base, {
    sections: {
      executiveSummary: "RedX is an early-stage company with no public registration, website, funding, customers, products or verified legal entity information."
    }
  });
  assert.match(result.sections.executiveSummary, /尚未完成公开实体核验/);
  assert.equal(__private.isPredominantlyEnglish(result.sections.executiveSummary), false);
});

test("meeting prep brief normalizes structured executive summaries into readable text", () => {
  const base = {
    researchReportMarkdown: "",
    sections: { executiveSummary: "原始摘要", sources: [] },
    claims: [],
    updateSuggestions: []
  };
  const result = mergeGeneratedBrief(base, {
    sections: {
      executiveSummary: {
        text: "RedX 公司实体仍待核实。",
        conclusion: "xLLM 技术线索可以公开验证。"
      }
    }
  });
  assert.equal(
    result.sections.executiveSummary,
    "RedX 公司实体仍待核实。\nxLLM 技术线索可以公开验证。"
  );
  assert.doesNotMatch(result.sections.executiveSummary, /text：|conclusion：|\[object Object\]/);
});

test("meeting prep brief keeps structured judgment arrays instead of object string pollution", () => {
  const sections = require("../meeting-prep/meeting-prep-brief-builder-service.js").ensureSections({
    keyJudgments: [{ judgment: "公司实体待核实", confidence: "high", inference: true }]
  });
  assert.deepEqual(sections.keyJudgments.items, [{
    text: "公司实体待核实",
    confidenceLevel: "high",
    inference: true
  }]);
  assert.doesNotMatch(JSON.stringify(sections.keyJudgments), /\\[object Object\\]/);
});
