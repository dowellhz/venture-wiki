"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createEntryWriteIntegrityService
} = require("../entry/entry-write-integrity-service.js");
const { createCitationEvidenceService } = require("../quality/citation-evidence-service.js");

test("entry write integrity repairs deterministic regression and audits it", async () => {
  const audit = [];
  const service = createEntryWriteIntegrityService({
    citationEvidenceService: createCitationEvidenceService(),
    appendAuditEvent: async (type, payload) => audit.push([type, payload]),
    now: () => "2026-08-01T00:00:00.000Z"
  });
  const previous = {
    id: "entry_1",
    type: "公司",
    summary: "原摘要",
    companyIntro: "原介绍",
    sections: { CEO: "张三" },
    sourceIds: ["s1"]
  };
  const entry = {
    id: "entry_1",
    type: "公司",
    summary: "",
    companyIntro: "",
    sections: { CEO: "" },
    sourceIds: ["s1"]
  };

  const result = await service.evaluateEntryWriteIntegrity({
    previous,
    entry,
    actor: "auto",
    draftId: "draft_1"
  });

  assert.equal(result.ok, true);
  assert.equal(result.repaired, true);
  assert.equal(entry.sections.CEO, "张三");
  assert.equal(audit[0][0], "entry.write_integrity.repaired");
  assert.equal(audit[0][1].checkedAt, "2026-08-01T00:00:00.000Z");
});

test("entry write integrity preserves a blocked update for retry", async () => {
  const service = createEntryWriteIntegrityService({
    citationEvidenceService: createCitationEvidenceService()
  });
  const entry = {
    id: "entry_1",
    summary: "来源不支持的新事实。",
    citations: {
      c1: { id: "c1", sourceId: "s1", target: "summary", quote: "不存在", claim: "新事实" }
    }
  };
  const result = await service.evaluateEntryWriteIntegrity({
    previous: { id: "entry_1", citations: {} },
    entry,
    sources: [{ id: "s1", parsedText: "无关内容。" }]
  });

  assert.equal(result.ok, false);
  assert.equal(result.contentRetained, true);
  assert.equal(entry.summary, "来源不支持的新事实。");
});
