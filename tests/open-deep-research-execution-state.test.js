"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createOpenDeepResearchClient,
  inspectResearchExecution
} = require("../ai/open-deep-research-client.js");

test("ODR execution state distinguishes failed delegated research from usable evidence", () => {
  const execution = inspectResearchExecution({
    values: {
      supervisor_messages: [{
        type: "ai",
        tool_calls: [
          { id: "call_failed", name: "ConductResearch", args: {} },
          { id: "call_success", name: "ConductResearch", args: {} }
        ]
      }, {
        type: "tool",
        name: "ConductResearch",
        tool_call_id: "call_failed",
        content: "Error executing delegated research: metadata unavailable"
      }, {
        type: "tool",
        name: "ConductResearch",
        tool_call_id: "call_success",
        content: "研究结论与来源：https://example.com/evidence"
      }]
    }
  });

  assert.equal(execution.failedToolCalls.length, 1);
  assert.equal(execution.failedToolCalls[0].id, "call_failed");
  assert.equal(execution.successfulResearchCalls, 1);
  assert.deepEqual(execution.pendingToolCalls, []);
});

test("ODR client rejects an ungrounded report when every delegated research call failed", async () => {
  const report = "# 摘要\n\n未经研究的报告包含行业规模、市场趋势、风险因素和参考来源。\n\n".repeat(4);
  const client = createOpenDeepResearchClient({
    baseUrl: "http://127.0.0.1:2024",
    assistantId: "agent",
    signalWithTimeout: (signal) => ({ signal, clear() {} }),
    fetchImpl: async (url) => {
      if (String(url).endsWith("/threads")) return jsonResponse({ thread_id: "thread_failed_research" });
      return jsonResponse({
        values: {
          final_report: report,
          supervisor_messages: [{
            type: "ai",
            tool_calls: [{ id: "call_failed", name: "ConductResearch", args: {} }]
          }, {
            type: "tool",
            name: "ConductResearch",
            tool_call_id: "call_failed",
            content: "Error executing delegated research: metadata unavailable"
          }]
        }
      });
    }
  });

  await assert.rejects(
    client.runResearch({ prompt: "研究 TileLang" }),
    /没有取得可用证据/
  );
});

test("ODR client can return an unverified report for draft preservation", async () => {
  const report = "# 摘要\n\n已生成但需要补充证据的行业研究报告。\n\n".repeat(8);
  const client = createOpenDeepResearchClient({
    baseUrl: "http://127.0.0.1:2024",
    assistantId: "agent",
    signalWithTimeout: (signal) => ({ signal, clear() {} }),
    fetchImpl: async (url) => {
      if (String(url).endsWith("/threads")) return jsonResponse({ thread_id: "thread_preserved" });
      return jsonResponse({
        values: {
          final_report: report,
          supervisor_messages: [{
            type: "ai",
            tool_calls: [{ id: "call_failed", name: "ConductResearch", args: {} }]
          }, {
            type: "tool",
            name: "ConductResearch",
            tool_call_id: "call_failed",
            content: "Error executing delegated research: search unavailable"
          }]
        }
      });
    }
  });

  const result = await client.runResearch({
    prompt: "研究 Token 效率",
    preserveUnverifiedReport: true
  });

  assert.equal(result.report, report.trim());
  assert.equal(result.execution.complete, false);
  assert.equal(result.execution.issues.length, 1);
  assert.match(result.execution.issues[0], /没有取得可用证据/);
});

function jsonResponse(payload, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
    text: async () => JSON.stringify(payload)
  };
}
