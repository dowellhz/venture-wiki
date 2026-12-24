"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createPageContentAiAuditService
} = require("../crawler/page-content-ai-audit-service.js");

test("page content AI audit samples the beginning, middle and end of full content", async () => {
  let request = null;
  const events = [];
  const service = createPageContentAiAuditService({
    structuredJsonModelService: {
      generateJson: async (input) => {
        request = input;
        return {
          ok: true,
          model: "test-model",
          value: { valid: true, confidence: 0.98, reason: "正文有效" }
        };
      }
    },
    appendAuditEvent: async (event, payload) => events.push({ event, payload }),
    maxExcerptChars: 900
  });
  const text = `HEAD_FACT${"A".repeat(3000)}MID_FACT${"B".repeat(3000)}TAIL_FACT`;
  const result = await service.auditPage({
    url: "https://example.com/report",
    title: "Company report",
    text,
    extractionEngine: "readability"
  });

  assert.equal(result.valid, true);
  assert.equal(result.model, "test-model");
  assert.match(request.prompt, /HEAD_FACT/);
  assert.match(request.prompt, /MID_FACT/);
  assert.match(request.prompt, /TAIL_FACT/);
  assert.equal(events[0].event, "crawler.page.ai_audited");
});

test("page content AI audit fails open when the model is unavailable", async () => {
  const events = [];
  const service = createPageContentAiAuditService({
    structuredJsonModelService: {
      generateJson: async () => ({ ok: false, error: "model timeout" })
    },
    appendAuditEvent: async (event, payload) => events.push({ event, payload })
  });
  const result = await service.auditPage({
    url: "https://example.com/report",
    text: "substantive company evidence"
  });

  assert.equal(result.available, false);
  assert.equal(result.valid, null);
  assert.equal(events[0].event, "crawler.page.ai_audit_unavailable");
});
