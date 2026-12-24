"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createIndustryResearchService
} = require("../report/industry-research-service.js");

test("industry research keeps a complete report when source enrichment fails", async () => {
  const service = createIndustryResearchService({
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async () => ({
        threadId: "thread_source_failure",
        report: buildTechnicalReport(),
        sources: [{ url: "https://example.com/source" }],
        figures: [],
        execution: {
          observable: true,
          successfulResearchCalls: 1,
          failedToolCalls: [],
          pendingToolCalls: []
        }
      })
    },
    researchSourceService: {
      fetchSeedSources: async () => ({ ok: true, pages: [], attempts: [], failures: [] }),
      hydrateResearchSources: async () => {
        throw new Error("来源服务暂不可用");
      }
    }
  });

  const result = await service.researchIndustry("来源失败仍可见", { researchTemplate: "technical" });

  assert.equal(result.autoPublishEligible, true, JSON.stringify(result.researchPlan));
  assert.match(result.text, /# 核心原理/);
  assert.ok(result.researchPlan.warnings.some((warning) => /来源服务暂不可用/.test(warning)));
  assert.deepEqual(result.researchPlan.blockingReasons, []);
  assert.equal(result.evidenceBundle.schemaVersion, 1);
  assert.equal(result.evidenceBundle.provenance.strategy, "open-deep-research");
  assert.equal(result.evidenceArtifactRef.kind, "research-evidence-bundle");
});

function buildTechnicalReport() {
  return [
    "# 摘要",
    "摘要正文。",
    "# 技术定义",
    "技术定义正文。",
    "# 问题背景",
    "问题背景正文。",
    "# 核心原理",
    "核心原理正文。",
    "# 技术路线",
    "技术路线正文。",
    "# 代表论文与项目",
    "代表项目正文。",
    "# 成熟度评估",
    "成熟度正文。",
    "# 技术瓶颈",
    "技术瓶颈正文。",
    "# 应用场景",
    "应用场景正文。",
    "# 未来演进",
    "未来演进正文。",
    "# 参考来源",
    "https://example.com/source",
    "扩展正文。".repeat(260)
  ].join("\n\n");
}
