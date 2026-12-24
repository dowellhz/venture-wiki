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

test("meeting prep service builds and versions a cited cross-domain brief", async () => {
  const saved = [];
  const service = createMeetingPrepService({
    now: () => NOW,
    knowledgeSource: {
      load: async () => ({
        company: { id: "company_1", title: "Acme", updatedAt: "2025-01-01" },
        leadership: [{ id: "person_1", title: "Alice", updatedAt: "2025-01-01" }],
        industry: { title: "AI", updatedAt: "2025-01-01" }
      })
    },
    researchProviders: {
      company: provider({
        summary: "Acme builds AI systems.",
        claims: [{ text: "Acme builds AI systems", confidence: 0.9, sourceUrls: ["https://acme.test/about"] }],
        sources: [{ url: "https://acme.test/about", title: "About" }]
      }),
      leadership: provider([{
        id: "person_1",
        title: "Alice",
        claims: [{ text: "Alice is CEO", confidence: 0.9, sourceUrls: ["https://acme.test/team"] }],
        sources: [{ url: "https://acme.test/team", title: "Team" }]
      }]),
      industry: provider({ title: "AI", updatedAt: NOW }),
      papers: provider([{ title: "Paper A", authors: [{ personId: "person_1", name: "Alice" }] }]),
      recentDevelopments: provider([])
    },
    repository: {
      save: async (brief) => {
        saved.push(brief);
        return Result.ok({ version: 2 });
      }
    }
  });

  const result = await service.generate({
    companyId: "company_1",
    companyName: "Acme",
    meetingAt: "2026-07-25",
    purpose: "investment",
    focusTopics: ["增长"]
  });

  assert.equal(result.ok, true);
  assert.equal(result.brief.version, 2);
  assert.equal(saved.at(-1).sections.papers[0].attribution.status, "confirmed");
  assert.equal(saved.at(-1).claims.length, 2);
  assert.equal(saved.at(-1).quality.ok, true);
  assert.equal(saved.at(-1).updateSuggestions.length, 0);
});

test("meeting prep service prefers one agentic deep research run over fixed domain searches", async () => {
  let domainCalls = 0;
  let deepCalls = 0;
  let reconciliationCalls = 0;
  let collectedContext = null;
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
        deepCalls += 1;
        collectedContext = context;
        return Result.ok({
          value: {
            report: INDUSTRY_REPORT_SECTIONS
              .map((section) => `# ${section}\n\n${"xLLM 公开研究与商业应用分析。".repeat(40)}`)
              .join("\n\n"),
            sources: [{ id: "s1", url: "https://example.com/xllm" }],
            claims: []
          }
        });
      }
    },
    resourceCollector: {
      isEnabled: () => true,
      collect: async () => Result.ok({
        value: {
          resources: [{ url: "https://github.com/xLLM-AI/xllm", excerpt: "xLLM source" }],
          sources: [{ id: "r1", url: "https://github.com/xLLM-AI/xllm" }],
          claims: [],
          queries: []
        }
      })
    },
    personEvidenceReconciler: {
      isEnabled: () => true,
      reconcile: async (context, deepResearch) => {
        reconciliationCalls += 1;
        assert.equal(deepResearch.sources[0].id, "s1");
        return Result.ok({
          value: {
            ...context.resourceBundle,
            resources: [
              ...context.resourceBundle.resources,
              { id: "r2", url: "https://example.com/person", excerpt: "person evidence" }
            ],
            sources: [
              ...context.resourceBundle.sources,
              { id: "r2", url: "https://example.com/person" }
            ],
            personEvidence: { people: [{ name: "刘童璇", authoritySourceIds: ["r2"] }] }
          }
        });
      }
    },
    personClaimAuditor: {
      audit: async () => Result.ok({
        available: true,
        claims: [{
          personName: "刘童璇",
          status: "relationship_unresolved",
          sourceUrls: []
        }]
      })
    },
    researchProviders: {
      company: { research: async () => { domainCalls += 1; return {}; } }
    },
    repository: { save: async () => Result.ok({ version: 1 }) }
  });
  const result = await service.generate({
    companyName: "RedX",
    attendeeNames: ["刘童璇"],
    focusTopics: ["xLLM"]
  });
  assert.equal(result.ok, true);
  assert.equal(deepCalls, 1);
  assert.equal(reconciliationCalls, 1);
  assert.equal(domainCalls, 0);
  assert.equal(collectedContext.resourceBundle.resources.length, 1);
  assert.deepEqual(result.brief.sourceIds, ["r1", "r2", "s1"]);
});

test("meeting prep service retains a failed research report instead of discarding generated content", async () => {
  const saved = [];
  const service = createMeetingPrepService({
    now: () => NOW,
    knowledgeSource: {
      load: async () => ({
        company: { title: "无尽前沿", dataStatus: "external-research-only" },
        leadership: [],
        industry: [],
        papers: [],
        recentDevelopments: []
      })
    },
    deepResearchService: {
      isEnabled: () => true,
      research: async () => Result.ok({
        value: {
          report: INDUSTRY_REPORT_SECTIONS
            .map((section) => `# ${section}\n\n${"同名候选仍待核实。".repeat(60)}`)
            .join("\n\n"),
          sources: [],
          claims: [],
          researchProgress: { discoveredSources: 47 }
        }
      })
    },
    resourceCollector: {
      isEnabled: () => true,
      collect: async () => Result.ok({
        value: {
          resources: [],
          sources: [],
          claims: [],
          queries: [],
          coverage: {
            seeds: ["陈思衡"],
            coveredSeeds: [],
            uncoveredSeeds: ["陈思衡"]
          }
        }
      })
    },
    repository: {
      save: async (brief) => {
        saved.push(brief);
        return Result.ok({ version: 3 });
      }
    }
  });

  const result = await service.generate({
    companyName: "无尽前沿",
    attendeeNames: ["陈思衡"]
  });

  assert.equal(result.ok, false);
  assert.equal(result.contentRetained, true);
  assert.equal(result.version, 3);
  assert.equal(result.brief.status, "needs_attention");
  assert.equal(saved[0].researchReportMarkdown.includes("同名候选仍待核实"), true);
  assert.match(result.error, /研究草稿已保留为 v3/);
});

test("meeting prep service generates a sparse brief without a company name or public sources", async () => {
  const saved = [];
  const service = createMeetingPrepService({
    now: () => NOW,
    knowledgeSource: {
      load: async () => ({
        company: {
          id: "",
          title: "",
          summary: "用户未提供公司名称；以人物和主题为基础。",
          dataStatus: "unresolved-company"
        },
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
    repository: {
      save: async (brief) => {
        saved.push(brief);
        return Result.ok({ version: 1 });
      }
    }
  });
  const result = await service.generate({
    attendeeNames: ["刘童璇"],
    focusTopics: ["xLLM", "商业开发"],
    knownFacts: ["刘童璇是创始人"]
  });
  assert.equal(result.ok, true);
  assert.equal(result.brief.companyName, "");
  assert.equal(result.brief.subjectName, "刘童璇 · xLLM、商业开发");
  assert.equal(result.brief.quality.ok, true);
  assert.ok(result.brief.quality.findings.some((item) => item.code === "unresolved_company"));
  assert.equal(saved.length, 2);
  assert.equal(saved[0].status, "draft");
});

test("meeting prep service fails closed for unresolved company and persistence errors", async () => {
  const unresolved = createMeetingPrepService({
    knowledgeSource: { load: async () => ({}) },
    repository: { save: async () => Result.ok({ version: 1 }) }
  });
  assert.equal((await unresolved.generate({ companyName: "Missing", meetingAt: "2026-07-25" })).ok, false);

  const persistenceFailure = createMeetingPrepService({
    knowledgeSource: {
      load: async () => ({
        company: { id: "company_1", title: "Acme", updatedAt: NOW },
        leadership: [{ updatedAt: NOW }],
        industry: { updatedAt: NOW },
        papers: [{ updatedAt: NOW }],
        recentDevelopments: [{ updatedAt: NOW }]
      })
    },
    repository: { save: async () => Result.fail("database unavailable") }
  });
  const failed = await persistenceFailure.generate({ companyId: "company_1", meetingAt: "2026-07-25" });
  assert.equal(failed.ok, false);
  assert.match(failed.error, /database unavailable/);
});
