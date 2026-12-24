"use strict";

const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { sourceUrlComparisonKey } = require("../shared/source-url-identity.js");

const FINANCING_DRAFT_PROVENANCE_VERSION = 1;

function createFinancingDraftProvenanceService({
  readSourcesByIds,
  writeDraftRecord,
  appendAuditEvent,
  now = () => new Date().toISOString()
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);

  async function verifyAndBackfill({ candidate = {}, draft = null, job = null } = {}) {
    if (!draft?.id || draft.type !== "公司") return Result.fail("融资雷达恢复目标不是公司草稿");
    try {
      const provenance = await resolveProvenance({ candidate, draft, job, readSourcesByIds });
      if (!provenance.confirmed) return Result.fail("无法确认历史草稿来自融资雷达");
      const verifiedAt = now();
      const nextDraft = {
        ...draft,
        qualityProfile: "financing_radar",
        financingRadarProvenance: {
          version: FINANCING_DRAFT_PROVENANCE_VERSION,
          method: provenance.method,
          candidateId: candidate.id || "",
          jobId: String(job?.id || ""),
          sourceIds: provenance.sourceIds,
          sourceUrl: candidate.sourceUrl || "",
          verifiedAt
        }
      };
      if (needsBackfill(draft)) {
        if (typeof writeDraftRecord !== "function") return Result.fail("融资雷达草稿 provenance 写入能力不可用");
        const write = await writeDraftRecord(nextDraft);
        if (write?.ok === false) return Result.fail(write.error || "融资雷达草稿 provenance 写入失败");
        await audit.record("financing.radar.draft_provenance.backfilled", {
          actor: "融资雷达历史草稿恢复",
          companyName: candidate.companyName || "",
          candidateId: candidate.id || "",
          draftId: draft.id,
          jobId: String(job?.id || ""),
          method: provenance.method,
          sourceIds: provenance.sourceIds,
          policyVersion: FINANCING_DRAFT_PROVENANCE_VERSION
        });
      }
      return Result.ok({ draft: nextDraft, provenance });
    } catch (error) {
      return Result.fail(error);
    }
  }

  return { verifyAndBackfill };
}

async function resolveProvenance({ candidate = {}, draft = {}, job = null, readSourcesByIds } = {}) {
  if (String(draft.qualityProfile || "").trim() === "financing_radar") {
    return confirmed("quality-profile", draft.sourceIds);
  }
  if (String(candidate.autoIngestDraftId || "").trim() === String(draft.id || "").trim()) {
    return confirmed("candidate-draft-link", draft.sourceIds);
  }
  if (isLinkedCompletedRadarJob(job, draft.id)) {
    return confirmed("completed-radar-job", draft.sourceIds);
  }
  const sourceIds = uniqueStrings(draft.sourceIds);
  if (!sourceIds.length || typeof readSourcesByIds !== "function") return unconfirmed();
  const sources = await readSourcesByIds(sourceIds);
  const matched = (Array.isArray(sources) ? sources : []).filter((source) => (
    hasRadarSourceSignal(source, candidate.companyName)
      && sourceMatchesCandidateUrl(source, candidate.sourceUrl)
  ));
  return matched.length
    ? confirmed("radar-source-link", matched.map((source) => source.id))
    : unconfirmed();
}

function isLinkedCompletedRadarJob(job = null, draftId = "") {
  if (!job || job.status !== "completed" || job.result?.ok !== true) return false;
  if (String(job.result?.draftId || "").trim() !== String(draftId || "").trim()) return false;
  const payload = job.payload || {};
  return payload.uploader === "融资雷达后台"
    || payload.channel === "融资雷达"
    || String(job.id || "").startsWith("job_financing_radar_");
}

function hasRadarSourceSignal(source = {}, companyName = "") {
  const title = cleanText(source.title);
  const company = cleanText(companyName);
  return /融资雷达/.test(cleanText([source.channel, source.uploader, title].join(" ")))
    && (!company || title.includes(company));
}

function sourceMatchesCandidateUrl(source = {}, candidateUrl = "") {
  const target = normalizeUrl(candidateUrl);
  if (!target) return false;
  return collectSourceUrls(source).some((url) => normalizeUrl(url) === target);
}

function collectSourceUrls(source = {}) {
  const text = [source.path, source.url, source.sourceUrl, source.originalUrl]
    .map((value) => String(value || ""))
    .join(" ");
  return text.match(/https?:\/\/[^\s;，。]+/gi) || [];
}

function normalizeUrl(value = "") {
  return sourceUrlComparisonKey(value);
}

function needsBackfill(current = {}) {
  return String(current.qualityProfile || "") !== "financing_radar"
    || !current.financingRadarProvenance
    || current.financingRadarProvenance.version !== FINANCING_DRAFT_PROVENANCE_VERSION;
}

function confirmed(method, sourceIds = []) {
  return { confirmed: true, method, sourceIds: uniqueStrings(sourceIds) };
}

function unconfirmed() {
  return { confirmed: false, method: "", sourceIds: [] };
}

function uniqueStrings(values = []) {
  return Array.from(new Set((Array.isArray(values) ? values : [])
    .map((value) => String(value || "").trim())
    .filter(Boolean)));
}

function cleanText(value = "") {
  return String(value || "").replace(/\s+/g, " ").trim();
}

module.exports = {
  FINANCING_DRAFT_PROVENANCE_VERSION,
  collectSourceUrls,
  createFinancingDraftProvenanceService,
  hasRadarSourceSignal,
  isLinkedCompletedRadarJob,
  resolveProvenance,
  sourceMatchesCandidateUrl
};
