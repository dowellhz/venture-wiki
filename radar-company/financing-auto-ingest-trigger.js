"use strict";

const { readFile } = require("node:fs/promises");
const path = require("node:path");

const { Result } = require("../shared/result.js");
const { withRetry } = require("../shared/retry.js");
const { DISCOVERY_SEED_SOURCE_ROLE } = require("../shared/company-source-role.js");
const { readPositiveInt } = require("./worker-runtime.js");
const { applyFinancingCandidateContract } = require("./financing-candidate-contract.js");
const {
  isGroundedDomesticCandidate
} = require("./financing-candidate-library-routing-service.js");
const {
  candidateKey,
  assertCandidateSubjectConsistency,
  buildCandidatePublicPages,
  buildCandidateIngestText,
  describeError
} = require("./auto-ingest-utils.js");

const DEFAULT_CANDIDATE_SOURCE_TEXT_CHARS = 3000;

function createRadarAutoIngestTrigger(deps = {}) {
  const dataDir = deps.dataDir;
  const fetchImpl = deps.fetch || globalThis.fetch;
  const internalApiHeaders = deps.internalApiHeaders || ((headers = {}) => headers);
  const getRuntimeEnvValue = deps.getRuntimeEnvValue || (() => "");
  const healthRetryOptions = deps.healthRetryOptions || {};

  async function triggerIngestPipeline(candidate, config, jobId) {
    const url = `${config.serverBaseUrl.replace(/\/+$/, "")}/api/ingest-materials`;
    const hydratedCandidate = await hydrateRadarCandidateSourceText(candidate, config);
    const response = await fetchImpl(url, {
      method: "POST",
      headers: internalApiHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(buildIngestPayload(hydratedCandidate, jobId, config))
    });
    if (!response.ok) throw new Error(`入库接口 HTTP ${response.status}: ${String(await response.text()).slice(0, 300)}`);
    return response.json();
  }

  async function approveRetainedDraft(draftId, config) {
    const url = `${config.serverBaseUrl.replace(/\/+$/, "")}/api/drafts/approve`;
    const response = await fetchImpl(url, {
      method: "POST",
      headers: internalApiHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        draftId,
        reviewer: "融资雷达历史草稿恢复",
        autoApproved: true,
        bypassQualityGate: false,
        qualityProfile: "financing_radar"
      })
    });
    if (!response.ok) throw new Error(`草稿审批接口 HTTP ${response.status}: ${String(await response.text()).slice(0, 300)}`);
    return response.json();
  }

  async function autoFixRetainedDraft(draftId, config) {
    const url = `${config.serverBaseUrl.replace(/\/+$/, "")}/api/drafts/auto-fix`;
    const response = await fetchImpl(url, {
      method: "POST",
      headers: internalApiHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        draftId,
        actor: "融资雷达历史草稿恢复",
        repairPlan: config.retainedDraftRepairPlan,
        qualityProfile: "financing_radar"
      })
    });
    if (!response.ok) throw new Error(`草稿自动修复接口 HTTP ${response.status}: ${String(await response.text()).slice(0, 300)}`);
    return response.json();
  }

  function buildIngestPayload(candidate, jobId, config = {}) {
    assertCandidateSubjectConsistency(candidate);
    const contractedCandidate = applyFinancingCandidateContract(candidate);
    return {
      jobId,
      ...(candidate.autoIngestTaskId ? { radarTask: {
        version: 1, taskId: candidate.autoIngestTaskId,
        candidateKey: candidateKey(candidate), attemptId: jobId
      } } : {}),
      background: true,
      uploader: "融资雷达后台",
      channel: "融资雷达",
      companyName: candidate.companyName,
      entryType: "公司",
      sourceType: "互联网检索资料",
      autoApprove: isGroundedDomesticCandidate(candidate, config),
      bypassQualityGate: false,
      materials: [{
        title: `${contractedCandidate.companyName} 融资雷达 ${contractedCandidate.financingDate || ""}`.trim(),
        text: buildCandidateIngestText(contractedCandidate),
        companyName: contractedCandidate.companyName,
        companyIngestCandidate: contractedCandidate.companyIngestCandidate,
        entryType: "公司",
        channel: "融资雷达",
        sourceType: "互联网检索资料",
        sourceRole: DISCOVERY_SEED_SOURCE_ROLE,
        path: contractedCandidate.sourceUrl,
        publicPages: buildCandidatePublicPages(contractedCandidate),
        version: `financing-radar:${candidateKey(contractedCandidate)}`
      }]
    };
  }

  async function hydrateRadarCandidateSourceText(candidate = {}, config = {}) {
    const sourceTextRef = String(candidate.sourceTextRef || "").trim();
    if (!sourceTextRef) return candidate;
    const maxChars = Math.max(100, Number(config.candidateSourceTextChars || DEFAULT_CANDIDATE_SOURCE_TEXT_CHARS));
    try {
      const fullPath = path.resolve(dataDir, sourceTextRef);
      if (!fullPath.startsWith(`${dataDir}${path.sep}`)) return candidate;
      return { ...candidate, sourceText: (await readFile(fullPath, "utf-8")).slice(0, maxChars) };
    } catch {
      return candidate;
    }
  }

  async function checkIngestServer(config) {
    const baseUrl = config.serverBaseUrl.replace(/\/+$/, "");
    const attempts = readPositiveInt(getRuntimeEnvValue("FINANCING_RADAR_SERVER_HEALTH_ATTEMPTS"), 6);
    let performedAttempts = 0;
    const checkHealth = withRetry(async () => {
      performedAttempts += 1;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3000);
      try {
        const response = await fetchImpl(`${baseUrl}/api/health`, { signal: controller.signal });
        if (response.ok) return Result.ok({ attempts: performedAttempts });
        const error = new Error(`健康检查 HTTP ${response.status}`);
        error.code = "HEALTH_HTTP_FAILURE";
        throw error;
      } finally {
        clearTimeout(timeout);
      }
    }, {
      maxAttempts: attempts,
      baseDelayMs: 1000,
      backoff: "fixed",
      ...healthRetryOptions
    });
    try {
      return await checkHealth();
    } catch (error) {
      return Result.fail(describeError(error), {
        code: error?.name === "AbortError" ? "timeout" : "unavailable",
        category: "transient",
        retryable: true,
        attempts: performedAttempts
      });
    }
  }

  return {
    approveRetainedDraft,
    autoFixRetainedDraft,
    checkIngestServer,
    hydrateRadarCandidateSourceText,
    triggerIngestPipeline
  };
}

module.exports = {
  DEFAULT_CANDIDATE_SOURCE_TEXT_CHARS,
  createRadarAutoIngestTrigger
};
