/* eslint no-unused-vars: 0 -- split scenario files intentionally share a stable fixture preamble */
"use strict";

const test = require("node:test");

const assert = require("node:assert/strict");

const { Result } = require("../shared/result.js");

const { createMeetingPrepService } = require("../meeting-prep/meeting-prep-service.js");

const { INDUSTRY_REPORT_SECTIONS } = require("../meeting-prep/meeting-prep-report-profile.js");

const NOW = "2026-07-20T00:00:00.000Z";

function provider(value) {
  return { research: async () => value };
}

test("meeting prep service checkpoints and restores the collected resource bundle", async () => {
  const checkpoints = [];
  const resourceBundle = {
    resources: [{ id: "r1", url: "https://example.com/source", excerpt: "Acme source" }],
    sources: [{ id: "r1", url: "https://example.com/source" }],
    claims: [],
    queries: [{ query: "Acme" }],
    coverage: { seeds: [], coveredSeeds: [], uncoveredSeeds: [] }
  };
  let collections = 0;
  let researchBundle = null;
  const service = createMeetingPrepService({
    now: () => NOW,
    knowledgeSource: {
      load: async () => ({
        company: { title: "Acme", dataStatus: "external-research-only" },
        leadership: [], industry: [], papers: [], recentDevelopments: []
      })
    },
    resourceCollector: {
      isEnabled: () => true,
      collect: async () => {
        collections += 1;
        return Result.ok({ value: resourceBundle });
      }
    },
    deepResearchService: {
      isEnabled: () => true,
      research: async (context) => {
        researchBundle = context.resourceBundle;
        return Result.ok({
          value: {
            report: INDUSTRY_REPORT_SECTIONS
              .map((section) => `# ${section}\n\n${"可核验研究内容。".repeat(60)}`)
              .join("\n\n"),
            sources: [], claims: []
          }
        });
      }
    },
    repository: { save: async () => Result.ok({ version: 1 }) }
  });

  const first = await service.generate({ companyName: "Acme" }, {
    checkpointData: { meetingPrep: { request: { companyName: "Acme" } } },
    checkpoint: async (patch) => checkpoints.push(patch)
  });
  assert.equal(first.ok, true);
  assert.equal(collections, 1);
  const resourceCheckpoint = checkpoints.find((patch) => patch.meetingPrep.stage === "resources-collected");
  assert.equal(resourceCheckpoint.meetingPrep.artifactsByStage["resources-collected"].resourceBundle, resourceBundle);
  const evidenceCheckpoint = checkpoints.find((patch) => patch.meetingPrep.stage === "evidence-normalized");
  const evidenceArtifacts = evidenceCheckpoint.meetingPrep.artifactsByStage["evidence-normalized"];
  assert.equal(evidenceArtifacts.evidence.schemaVersion, 1);
  assert.equal(evidenceArtifacts.evidence.provenance.strategy, "agentic-research");
  assert.equal(evidenceArtifacts.evidenceArtifactRef.kind, "research-evidence-bundle");
  assert.match(evidenceArtifacts.evidenceArtifactRef.contentHash, /^sha256:[a-f0-9]{64}$/);

  researchBundle = null;
  const second = await service.generate({ companyName: "Acme" }, {
    checkpointData: resourceCheckpoint,
    checkpoint: async () => {}
  });
  assert.equal(second.ok, true);
  assert.equal(collections, 1);
  assert.equal(researchBundle, resourceBundle);
});

test("meeting prep service passes related historical research to the agent as leads", async () => {
  let researchContext;
  const service = createMeetingPrepService({
    now: () => NOW,
    knowledgeSource: {
      load: async () => ({
        company: { title: "RedX", dataStatus: "external-research-only" },
        leadership: [],
        industry: [],
        papers: [],
        recentDevelopments: []
      })
    },
    deepResearchService: {
      isEnabled: () => true,
      research: async (context) => {
        researchContext = context;
        return Result.ok({
          value: {
            report: INDUSTRY_REPORT_SECTIONS
              .map((section) => `# ${section}\n\n${"有来源的研究内容。".repeat(50)}`)
              .join("\n\n"),
            sources: [{ id: "s1", url: "https://example.com/xllm" }],
            claims: [],
            researchProgress: { discoveredSources: 1 }
          }
        });
      }
    },
    resourceCollector: {
      isEnabled: () => true,
      collect: async () => Result.ok({
        value: {
          resources: [{ url: "https://example.com/xllm", excerpt: "xLLM 刘童璇" }],
          sources: [{ id: "r1", url: "https://example.com/xllm" }],
          claims: [],
          queries: [],
          coverage: {
            seeds: ["刘童璇", "xLLM"],
            coveredSeeds: ["刘童璇", "xLLM"],
            uncoveredSeeds: []
          }
        }
      })
    },
    repository: {
      findRelated: async () => [{
        id: "old",
        researchReportMarkdown: "上一版确认了 xLLM 论文线索。"
      }],
      save: async () => Result.ok({ version: 1 })
    }
  });
  const result = await service.generate({
    companyName: "RedX",
    attendeeNames: ["刘童璇"],
    focusTopics: ["xLLM"]
  });
  assert.equal(result.ok, true);
  assert.equal(researchContext.priorResearch[0].id, "old");
  assert.equal(result.brief.researchTrace.priorResearchCount, 1);
});

test("meeting prep synthesis keeps fetched sources and maps generated claims to verified URLs", async () => {
  const progress = [];
  const service = createMeetingPrepService({
    now: () => NOW,
    knowledgeSource: {
      load: async () => ({
        company: { title: "RedX", dataStatus: "external-research-only" },
        leadership: [],
        industry: [],
        papers: [],
        recentDevelopments: []
      })
    },
    resourceCollector: {
      isEnabled: () => true,
      collect: async () => Result.ok({
        value: {
          resources: [],
          sources: [{ id: "verified-source", url: "https://example.com/xllm", title: "xLLM" }],
          claims: [],
          queries: []
        }
      })
    },
    synthesizer: {
      synthesize: async () => ({
        sections: {
          sources: [{ id: "invented", url: "https://invented.test" }],
          executiveSummary: "xLLM 是公开推理项目。"
        },
        claims: [{
          text: "xLLM 是公开推理项目",
          domain: "technology",
          confidence: 0.9,
          sourceUrls: ["https://example.com/xllm", "https://invented.test"]
        }]
      })
    },
    repository: { save: async () => Result.ok({ version: 1 }) }
  });
  const result = await service.generate(
    { companyName: "RedX", focusTopics: ["xLLM"] },
    { onProgress: (event) => progress.push(event) }
  );
  assert.equal(result.ok, true);
  assert.deepEqual(result.brief.sections.sources, [{
    id: "verified-source",
    url: "https://example.com/xllm",
    title: "xLLM",
    publisher: "",
    publishedAt: "",
    retrievedAt: NOW,
    sourceType: "web"
  }]);
  assert.deepEqual(result.brief.claims[0].sourceIds, ["verified-source"]);
  assert.equal(result.brief.quality.claimCoverage, 1);
  assert.deepEqual(progress.map((event) => event.stage), [
    "resource-collection",
    "resource-collection",
    "evidence-normalization",
    "brief-synthesis",
    "brief-synthesis",
    "quality-gate",
    "persist-brief"
  ]);
});

test("meeting prep service degrades domain failures into visible gaps", async () => {
  const service = createMeetingPrepService({
    now: () => NOW,
    knowledgeSource: {
      load: async () => ({
        company: {
          id: "company_1",
          title: "Acme",
          updatedAt: NOW,
          sources: [{ id: "s1", url: "https://a.test" }, { id: "s2", url: "https://b.test" }]
        },
        leadership: [{ id: "person_1", title: "Alice", updatedAt: NOW }],
        industry: { title: "AI", updatedAt: NOW },
        papers: [],
        recentDevelopments: []
      })
    },
    researchProviders: {
      papers: { research: async () => { throw new Error("academic provider timeout"); } },
      recentDevelopments: provider([])
    },
    repository: { save: async () => Result.ok({ version: 1 }) }
  });
  const result = await service.generate({ companyId: "company_1", meetingAt: "2026-07-25" });
  assert.equal(result.ok, true);
  assert.match(result.brief.gaps.map((gap) => gap.reason).join("\n"), /academic provider timeout/);
});

test("meeting prep service normalizes sparse model section shapes before quality inspection", async () => {
  const service = createMeetingPrepService({
    now: () => NOW,
    knowledgeSource: {
      load: async () => ({
        company: { title: "", summary: "公司待确认", dataStatus: "unresolved-company" },
        leadership: [],
        industry: [],
        papers: [],
        recentDevelopments: []
      })
    },
    researchProviders: {
      company: provider({}),
      leadership: provider([]),
      industry: provider([]),
      papers: provider([]),
      recentDevelopments: provider([])
    },
    synthesizer: {
      synthesize: async () => ({
        sections: {
          papers: { summary: "没有检索到公开论文" },
          leadership: { name: "刘童璇", role: "用户称为创始人，待核实" },
          questions: {
            mustAsk: "公司的正式名称是什么？",
            explore: ["xLLM 的技术边界是什么？"]
          },
          keyJudgments: "公开资料不足"
        }
      })
    },
    repository: { save: async () => Result.ok({ version: 1 }) }
  });
  const result = await service.generate({
    attendeeNames: ["刘童璇"],
    focusTopics: ["xLLM"],
    knownFacts: ["刘童璇是创始人"]
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.brief.sections.papers, [{ summary: "没有检索到公开论文" }]);
  assert.deepEqual(result.brief.sections.questions.mustAsk, ["公司的正式名称是什么？"]);
  assert.deepEqual(result.brief.sections.keyJudgments, {
    items: [{ text: "公开资料不足" }]
  });
});
