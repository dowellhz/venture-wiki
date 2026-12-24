"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { runIndustryOpenDeepResearch } = require("../report/industry-research-execution-service.js");
const {
  buildInterruptedIndustryResearchMaterial
} = require("../report/industry-research-interrupted-material-builder.js");
const {
  recoverInterruptedIndustryResearch
} = require("../report/industry-research-interrupted-recovery-service.js");
const { resolveIndustryResearchTemplate } = require("../report/industry-research-templates.js");

test("industry research retries a transport failure by resuming the checkpointed run", async () => {
  const calls = [];
  const audits = [];
  const context = {
    checkpointData: null,
    checkpoint: async (patch) => {
      context.checkpointData = { ...(context.checkpointData || {}), ...patch };
    }
  };
  const result = await runIndustryOpenDeepResearch({
    openDeepResearchClient: {
      runResearch: async ({ checkpoint, resume }) => {
        calls.push(resume);
        if (calls.length === 1) {
          await checkpoint({
            openDeepResearch: { threadId: "thread_same", runId: "run_same", status: "running" }
          });
          throw new TypeError("fetch failed");
        }
        return { threadId: resume.threadId, runId: resume.runId, report: "完成" };
      }
    },
    request: { prompt: "研究 Agent OS" },
    context,
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    audit: { title: "Agent OS", researchTemplate: "technical" },
    retryPolicy: { maxAttempts: 2, baseDelayMs: 0 }
  });

  assert.equal(calls[0], null);
  assert.equal(calls[1].threadId, "thread_same");
  assert.equal(calls[1].runId, "run_same");
  assert.equal(result.report, "完成");
  assert.equal(audits[0].type, "industry.research.transport_retry");
});

test("interrupted industry research preserves a visible draft and recovery pointer", () => {
  const template = resolveIndustryResearchTemplate("technical");
  const error = Object.assign(new Error("Open Deep Research 调用失败：fetch failed"), {
    pipelineStep: "generate",
    retryable: true
  });
  const material = buildInterruptedIndustryResearchMaterial({
    title: "Agent OS",
    template,
    error,
    checkpoint: { threadId: "thread_1", runId: "run_1", status: "transport_retry_exhausted" },
    now: () => "2026-08-04T00:00:00.000Z"
  });

  assert.match(material.text, /不是最终研究结论/);
  assert.equal(material.autoPublishEligible, false);
  assert.equal(material.researchPlan.generation.status, "interrupted");
  assert.equal(material.researchPlan.openDeepResearch.runId, "run_1");
  assert.equal(material.researchPlan.reaudit.retryable, true);
});

test("checkpoint recovery exhaustion is preserved for manual review without another automatic run", () => {
  const template = resolveIndustryResearchTemplate("technical");
  const error = Object.assign(new Error("checkpoint 自动恢复次数已达上限"), {
    code: "OPEN_DEEP_RESEARCH_RECOVERY_EXHAUSTED",
    pipelineStep: "generate",
    retryable: false
  });
  const material = buildInterruptedIndustryResearchMaterial({
    title: "Agent OS",
    template,
    error,
    checkpoint: { threadId: "missing_thread", runId: "missing_run", recoveryCount: 1 }
  });

  assert.equal(material.researchPlan.repair.retryable, false);
  assert.equal(material.researchPlan.reaudit.retryable, false);
});

test("interrupted draft recovery attaches to its original ODR run", async () => {
  let receivedResume = null;
  const template = resolveIndustryResearchTemplate("technical");
  const draft = {
    title: "Agent OS",
    researchPlan: {
      planning: { status: "fallback", sections: [], questions: [], queryGroups: [] },
      openDeepResearch: { threadId: "thread_old", runId: "run_old" }
    }
  };
  const result = await recoverInterruptedIndustryResearch({
    draft,
    template,
    openDeepResearchClient: {
      runResearch: async ({ resume }) => {
        receivedResume = resume;
        return { threadId: resume.threadId, runId: resume.runId, report: "# 恢复报告\n\n正文", sources: [] };
      }
    },
    context: {},
    appendAuditEvent: async () => {}
  });

  assert.equal(result.ok, true);
  assert.equal(receivedResume.runId, "run_old");
  assert.match(result.result.report, /恢复报告/);
});
