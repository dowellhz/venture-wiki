"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  extractFinalReport,
  extractReportCompletion,
  looksLikeFailureReport
} = require("../ai/open-deep-research/report-extractor.js");

const report = (title, tail = "结论。") => `# ${title}\n\n## 摘要\n${"行业分析内容。".repeat(30)}\n\n## 参考来源\n- https://example.test\n\n${tail}`;

test("ODR report extractor prefers complete nested report keys", () => {
  const shorter = report("Short");
  const longer = `${report("Long")}\n${"补充信息。".repeat(100)}`;
  const circular = { answer: shorter, nested: { markdown: longer } };
  circular.self = circular;
  assert.equal(extractFinalReport(circular), longer.trim());
});

test("ODR report extractor reads output, roleless and non-user messages", () => {
  const assistant = report("Assistant");
  const roleless = `${report("Roleless")}\n${"更多。".repeat(50)}`;
  const tool = report("Tool");
  const extracted = extractFinalReport({ messages: [
    { role: "user", content: report("User should not win") },
    { role: "assistant", content: assistant },
    { content: [{ text: roleless }, { content: "tail" }, "plain"] },
    { type: "tool", content: [{ text: tool }] }
  ] });
  assert.match(extracted, /^# (Assistant|Roleless|Tool)/);
  assert.doesNotMatch(extracted, /User should not win/);
});

test("ODR report extractor traverses values and malformed content", () => {
  const final = report("Values");
  const value = {
    values: { messages: [null, { type: "ai", content: final }, { role: "human", content: "question" }] },
    arrays: [null, 1, { messages: [{ role: "system", content: { text: "unsupported" } }] }]
  };
  assert.equal(extractFinalReport(value), final.trim());
  assert.equal(extractFinalReport(null), "");
  assert.equal(extractFinalReport({ final_report: "short" }), "short");
});

test("ODR report extractor scores references and abrupt truncation", () => {
  const abrupt = `# Abrupt\n\n${"市场趋势分析内容".repeat(40)}，`;
  const complete = `# Complete\n\n## 摘要\n${"市场内容。".repeat(30)}\n\n## 参考来源`;
  assert.equal(extractFinalReport({ final_report: abrupt, answer: complete }), complete.trim());
  const punctuated = `${"行业市场风险趋势。".repeat(30)} Done!`;
  assert.equal(extractFinalReport({ report: punctuated }), punctuated.trim());
});

test("ODR report extractor deduplicates candidates and joins content arrays", () => {
  const value = report("Duplicate");
  const extracted = extractFinalReport({
    finalReport: value,
    nested: { final_report: value },
    messages: [{ role: "assistant", content: ["prefix", { text: value }, {}, { content: "suffix" }] }]
  });
  assert.match(extracted, /# Duplicate/);
  assert.equal(extracted.includes("prefix"), false);
});

test("ODR report extractor records a token-limit completion as truncated", () => {
  const final = report("Truncated", "商业模式仍需核验。");
  const completion = extractReportCompletion({
    values: {
      final_report: final,
      messages: [{
        role: "assistant",
        content: final,
        response_metadata: {
          finish_reason: "length",
          token_usage: {
            prompt_tokens: 21100,
            completion_tokens: 10000
          }
        }
      }]
    }
  }, final);
  assert.deepEqual(completion, {
    finishReason: "length",
    inputTokens: 21100,
    outputTokens: 10000,
    truncated: true
  });
});

test("ODR report extractor rejects model error text masquerading as a report", () => {
  const failure = "Error generating final report: Error code: 503 - Service is too busy. 市场趋势风险。";
  assert.equal(looksLikeFailureReport(failure), true);
  assert.equal(extractFinalReport({ final_report: failure }), "");
  assert.equal(extractFinalReport({
    final_report: failure,
    answer: report("Recovered")
  }), report("Recovered").trim());
});
