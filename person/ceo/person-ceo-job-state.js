const { generateCompanyAliases, normalizeCompanyAliases } = require("../../shared-company/company-alias-utils.js");

function preservePersonDataStatus(current = "", next = "enriched") {
  const value = String(current || "").trim();
  if (["verified", "published", "manual_verified"].includes(value)) return value;
  return next || value || "enriched";
}

function markEnrichmentState(person = {}, status = "queued", payload = {}, { now = () => new Date().toISOString() } = {}) {
  const timestamp = now();
  const previousDataStatus = person.personProfile?.dataStatus || "";
  person.personProfile = {
    ...(person.personProfile || {}),
    dataStatus: preservePersonDataStatus(person.personProfile?.dataStatus, status),
    enrichmentStatus: status,
    enrichmentPreviousDataStatus: status === "enriching"
      ? previousDataStatus
      : (person.personProfile?.enrichmentPreviousDataStatus || ""),
    enrichmentQueuedAt: person.personProfile?.enrichmentQueuedAt || timestamp,
    enrichmentUpdatedAt: timestamp,
    enrichmentError: ""
  };
  person.personEnrichmentJobs = [{
    id: payload.jobId || "",
    mode: payload.mode || "ceo_profile_refresh",
    status,
    createdAt: timestamp,
    updatedAt: timestamp,
    result: {}
  }, ...(Array.isArray(person.personEnrichmentJobs) ? person.personEnrichmentJobs : [])].slice(0, 50);
  person.updatedAt = timestamp;
}

function markEnrichmentFailure(person = {}, payload = {}, error, {
  checkpoint = null,
  now = () => new Date().toISOString()
} = {}) {
  const timestamp = now();
  const reason = error?.message || String(error || "人物补全失败");
  const previousDataStatus = person.personProfile?.enrichmentPreviousDataStatus
    || (person.personProfile?.dataStatus === "enriching" ? "" : person.personProfile?.dataStatus)
    || "";
  const failedProfile = {
    ...(person.personProfile || {}),
    dataStatus: previousDataStatus,
    enrichmentStatus: "failed",
    enrichmentPreviousDataStatus: "",
    enrichmentUpdatedAt: timestamp,
    enrichmentError: reason
  };
  if (!previousDataStatus) delete failedProfile.dataStatus;
  person.personProfile = failedProfile;
  person.personEnrichmentJobs = [{
    id: payload.jobId || "",
    mode: payload.mode || "ceo_profile_refresh",
    status: "failed",
    createdAt: timestamp,
    updatedAt: timestamp,
    result: {
      error: reason,
      retryable: true,
      retainedContent: true,
      checkpointStage: checkpoint?.stage || "",
      nextStep: checkpoint?.nextStep || "retry"
    }
  }, ...(Array.isArray(person.personEnrichmentJobs) ? person.personEnrichmentJobs : [])].slice(0, 50);
  person.updatedAt = timestamp;
  return person;
}

function buildCompanyNames(company = {}, payloadAliases = []) {
  return Array.from(new Set([
    company.title,
    company.companyIntroData?.basicInfo?.公司名称,
    ...(normalizeCompanyAliases(company.companyAliases || "")),
    ...(normalizeCompanyAliases(company.aliases || "")),
    ...(payloadAliases || []),
    ...(generateCompanyAliases(company) || [])
  ].map((item) => String(item || "").trim()).filter(Boolean)));
}

function buildPayloadCompany(payload = {}) {
  return {
    id: payload.companyId || "",
    type: "公司",
    title: payload.companyName || "",
    companyAliases: payload.companyAliases || []
  };
}

function ensureCollections(state = {}) {
  if (!Array.isArray(state.entries)) state.entries = [];
}

function stableId(prefix, parts = []) {
  const text = [prefix, ...parts].map((item) => String(item || "").trim()).join(":");
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) hash = ((hash << 5) - hash + text.charCodeAt(i)) | 0;
  return `${prefix}_${Math.abs(hash).toString(36)}`;
}

module.exports = {
  buildCompanyNames,
  buildPayloadCompany,
  ensureCollections,
  markEnrichmentFailure,
  markEnrichmentState,
  preservePersonDataStatus,
  stableId
};
