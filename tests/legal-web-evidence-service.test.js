"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createLegalWebEvidenceService
} = require("../legal-document/legal-web-evidence-service.js");

const NOW = "2026-10-05T00:00:00.000Z";

test("legal web evidence returns a canonical bundle for authoritative search output", async () => {
  const service = createLegalWebEvidenceService({
    now: () => NOW,
    requirementGapService: {
      analyze: () => ({
        issue: "美国出口管制",
        missing: [{ key: "current_rule" }],
        factualSubjects: [],
        queries: [{ key: "rule", query: "site:ecfr.gov export control" }]
      })
    },
    crawlerService: {
      fetchConfiguredSearchInfo: async () => ({
        providers: ["configured"],
        pages: [{
          url: "https://www.ecfr.gov/current/title-15",
          title: "eCFR Title 15",
          rawText: "Current export administration regulations.".repeat(10)
        }]
      })
    }
  });

  const result = await service.collect({ question: "当前美国出口管制规则是什么？" });
  assert.equal(result.trace.webSearchStatus, "searched");
  assert.equal(result.evidenceBundle.schemaVersion, 1);
  assert.equal(result.evidenceBundle.sources.length, 1);
  assert.equal(result.evidenceBundle.provenance.strategy, "legal-authority-search");
  assert.equal(result.evidenceArtifactRef.kind, "research-evidence-bundle");
});

test("legal web evidence retains an observable empty bundle when search is unavailable", async () => {
  const service = createLegalWebEvidenceService({
    now: () => NOW,
    requirementGapService: {
      analyze: () => ({
        issue: "数据规则",
        missing: [{ key: "current_rule", reason: "缺少现行规则" }],
        factualSubjects: [],
        queries: [{ key: "rule", query: "current data rule" }]
      })
    }
  });

  const result = await service.collect({ question: "现行规则？" });
  assert.equal(result.trace.webSearchStatus, "unavailable");
  assert.equal(result.evidenceBundle.completeness.status, "partial");
  assert.deepEqual(result.evidenceBundle.completeness.gaps, ["缺少现行规则"]);
});
