"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createEntryCitationWriteGateService,
  findChangedCitationIds
} = require("../entry/entry-citation-write-gate-service.js");
const { createCitationEvidenceService } = require("../quality/citation-evidence-service.js");

test("citation write gate warns but does not block an untouched legacy citation", async () => {
  const service = createEntryCitationWriteGateService({
    citationEvidenceService: createCitationEvidenceService()
  });
  const legacyCitation = {
    id: "c1",
    sourceId: "s1",
    target: "summary",
    quote: "不存在于来源中的旧引文",
    claim: "旧事实"
  };
  const result = await service.evaluateCitationWrite({
    previous: { citations: { c1: legacyCitation } },
    next: { citations: { c1: legacyCitation } },
    sources: [{ id: "s1", parsedText: "来源正文" }]
  });

  assert.equal(result.ok, true);
  assert.equal(result.warnings[0].kind, "legacy_citation_unverifiable");
  assert.deepEqual(result.warnings[0].citationIds, ["c1"]);
});

test("citation write gate automatically rebuilds a changed invalid citation", async () => {
  const service = createEntryCitationWriteGateService({
    citationEvidenceService: createCitationEvidenceService({ quoteMinLength: 8 })
  });
  const next = {
    summary: "测试公司于2026年完成A轮融资。",
    citations: {
      c1: { id: "c1", sourceId: "s1", target: "summary", quote: "错误引文", claim: "融资事实" }
    }
  };
  const result = await service.evaluateCitationWrite({
    previous: { citations: {} },
    next,
    sources: [{ id: "s1", title: "融资新闻", parsedText: "测试公司于2026年完成A轮融资。投资方为示例资本。" }]
  });

  assert.equal(result.ok, true);
  assert.equal(result.repaired, true);
  assert.equal(Object.keys(next.citations).length > 0, true);
  assert.equal(result.verification.every((item) => item.ok), true);
});

test("citation write gate blocks changed citations that cannot be rebuilt", async () => {
  const service = createEntryCitationWriteGateService({
    citationEvidenceService: createCitationEvidenceService()
  });
  const result = await service.evaluateCitationWrite({
    previous: { citations: {} },
    next: {
      summary: "完全无法由来源支持的新事实。",
      citations: {
        c1: { id: "c1", sourceId: "s1", target: "summary", quote: "伪造引文", claim: "新事实" }
      }
    },
    sources: [{ id: "s1", parsedText: "无关来源内容。" }]
  });

  assert.equal(result.ok, false);
  assert.equal(result.reason, "changed_citation_unverifiable");
  assert.equal(result.contentRetained, true);
});

test("citation diff is stable across object key ordering", () => {
  assert.deepEqual(findChangedCitationIds(
    { c1: { id: "c1", quote: "证据", sourceId: "s1" } },
    { c1: { sourceId: "s1", quote: "证据", id: "c1" }, c2: { id: "c2" } }
  ), ["c2"]);
});

test("citation write gate fails closed when the evidence service is unavailable", async () => {
  const service = createEntryCitationWriteGateService();
  const result = await service.evaluateCitationWrite({ next: {} });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "citation_service_unavailable");
});
