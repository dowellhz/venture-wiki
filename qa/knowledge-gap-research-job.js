"use strict";

const { Result } = require("../shared/result.js");
const { withRetry } = require("../shared/retry.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");

const { KNOWLEDGE_GAP_RESEARCH_JOB_TYPE } = require("../core/contracts/ingest-worker-job-types.js");

function buildKnowledgeGapResearchJob(workItem = {}) {
  const fingerprint = String(workItem.fingerprint || "").trim();
  const entryId = String(workItem.entryId || "").trim();
  const attempt = Math.max(1, Number(workItem.automaticAttempts || 1));
  if (!fingerprint || !entryId) return null;
  return {
    jobId: `job_knowledge_gap_${fingerprint.slice(0, 24)}_${attempt}`,
    type: KNOWLEDGE_GAP_RESEARCH_JOB_TYPE,
    payload: {
      workItemId: String(workItem.id || "").trim(),
      fingerprint,
      entryId,
      question: String(workItem.question || "").trim(),
      intents: uniqueStrings(workItem.intents),
      evidenceRequirements: uniqueStrings(workItem.evidenceRequirements),
      missingEvidence: uniqueStrings(workItem.missingEvidence),
      targetFields: resolveKnowledgeGapTargetFields(workItem),
      automaticAttempt: attempt
    }
  };
}

async function enqueueKnowledgeGapResearchJob({
  workItem,
  enqueuePersistedJob
} = {}) {
  const job = buildKnowledgeGapResearchJob(workItem);
  if (!job) return Result.ok({ status: "skipped", reason: "entry_or_fingerprint_missing" });
  if (typeof enqueuePersistedJob !== "function") {
    return Result.fail("Knowledge gap research queue unavailable", {
      status: "queue_unavailable",
      job
    });
  }
  const queued = await enqueuePersistedJob(job.jobId, {
    type: job.type,
    payload: job.payload
  });
  if (queued?.ok === false) return queued;
  return Result.ok({ status: queued?.duplicate ? "duplicate" : "queued", job, queued });
}

async function runKnowledgeGapResearchJob({
  job,
  entryRegenerationPort,
  repository,
  appendAuditEvent = async () => {},
  now = () => new Date().toISOString(),
  context = {},
  maxRegenerationAttempts = 2
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);
  const payload = job?.payload || {};
  if (!payload.workItemId || !payload.entryId) {
    return Result.fail("Knowledge gap research payload is incomplete", { contentRetained: true });
  }
  if (typeof entryRegenerationPort?.regenerateForEvidence !== "function") {
    return Result.fail("Entry regeneration unavailable", { contentRetained: true });
  }
  let latest = null;
  try {
    const regenerate = withRetry(async () => {
      latest = await entryRegenerationPort.regenerateForEvidence({
        entryId: payload.entryId,
        actor: "QA知识缺口自动研究",
        autoApprove: true,
        targetFields: payload.targetFields || [],
        remediationAttempt: payload.automaticAttempt || 1,
        remediationPlan: buildKnowledgeGapRemediationPlan(payload),
        bypassQualityGate: false
      }, context);
      if (!latest?.ok) throw new KnowledgeGapResearchIncompleteError(latest.error || "定向研究未完成");
      return latest;
    }, {
      maxAttempts: Math.max(1, Number(maxRegenerationAttempts || 2)),
      baseDelayMs: 0,
      shouldRetry: (error) => error instanceof KnowledgeGapResearchIncompleteError
    });
    const result = await regenerate();
    const resolved = Boolean(result.autoApproved && result.entryId);
    await repository?.completeKnowledgeGapResearch?.({
      id: payload.workItemId,
      status: resolved ? "resolved" : "evidence_pending",
      nextAction: resolved ? "none" : "await_quality_resolution",
      completedAt: now(),
      result: summarizeResearchResult(result)
    });
    await audit.record(resolved ? "qa.knowledge_gap.research_resolved" : "qa.knowledge_gap.research_retained", {
      actor: "QA知识缺口自动研究",
      workItemId: payload.workItemId,
      entryId: payload.entryId,
      draftId: result.draftId || "",
      publishedEntryId: result.entryId || "",
      autoApproved: resolved,
      contentRetained: true
    });
    return Result.ok({ status: resolved ? "resolved" : "evidence_pending", result, contentRetained: true });
  } catch (error) {
    await repository?.completeKnowledgeGapResearch?.({
      id: payload.workItemId,
      status: "evidence_pending",
      nextAction: "await_new_evidence",
      completedAt: now(),
      result: summarizeResearchResult(latest, error)
    });
    await audit.record("qa.knowledge_gap.research_failed", {
      actor: "QA知识缺口自动研究",
      workItemId: payload.workItemId,
      entryId: payload.entryId,
      draftId: latest?.draftId || "",
      reason: error?.message || String(error),
      contentRetained: true
    });
    return Result.fail(error, {
      status: "evidence_pending",
      workItemId: payload.workItemId,
      draftId: latest?.draftId || "",
      contentRetained: true
    });
  }
}

class KnowledgeGapResearchIncompleteError extends Error {
  constructor(message) {
    super(message);
    this.name = "KnowledgeGapResearchIncompleteError";
  }
}

function buildKnowledgeGapRemediationPlan(payload = {}) {
  return {
    planId: `qa-gap:${payload.fingerprint || payload.workItemId || "unknown"}`,
    source: "qa_knowledge_gap",
    question: payload.question || "",
    evidenceRequirements: uniqueStrings(payload.evidenceRequirements),
    missingEvidence: uniqueStrings(payload.missingEvidence),
    targetSections: uniqueStrings(payload.targetFields)
  };
}

function resolveKnowledgeGapTargetFields(workItem = {}) {
  const values = [
    ...uniqueStrings(workItem.intents),
    ...uniqueStrings(workItem.evidenceRequirements),
    ...uniqueStrings(workItem.missingEvidence)
  ].join(" ").toLowerCase();
  const fields = [];
  addWhen(fields, values, /ceo|director|executive|高管|管理层|董事/, ["CEO"]);
  addWhen(fields, values, /创始|founder|团队/, ["创始团队"]);
  addWhen(fields, values, /融资|funding|投资方|估值/, ["本轮融资", "融资历史"]);
  addWhen(fields, values, /财务|营收|收入|利润|经营数据|financial/, ["财务与经营数据"]);
  addWhen(fields, values, /风险|问题|诉讼|合规|risk/, ["风险与问题"]);
  addWhen(fields, values, /产品|服务|product/, ["产品与服务", "核心业务"]);
  addWhen(fields, values, /商业模式|盈利模式|business model/, ["商业模式"]);
  addWhen(fields, values, /进展|客户|合作|里程碑|progress/, ["经营进展"]);
  addWhen(fields, values, /简介|定位|company profile/, ["公司简介", "公司定位"]);
  return uniqueStrings(fields);
}

function addWhen(target, haystack, pattern, values) {
  if (pattern.test(haystack)) target.push(...values);
}

function summarizeResearchResult(result, error = null) {
  return {
    ok: Boolean(result?.ok),
    draftId: result?.draftId || "",
    entryId: result?.entryId || "",
    autoApproved: Boolean(result?.autoApproved),
    reason: error?.message || result?.error || ""
  };
}

function uniqueStrings(values) {
  return Array.from(new Set((Array.isArray(values) ? values : [values])
    .map((value) => String(value || "").trim())
    .filter(Boolean)));
}

module.exports = {
  KNOWLEDGE_GAP_RESEARCH_JOB_TYPE,
  buildKnowledgeGapRemediationPlan,
  buildKnowledgeGapResearchJob,
  enqueueKnowledgeGapResearchJob,
  resolveKnowledgeGapTargetFields,
  runKnowledgeGapResearchJob
};
