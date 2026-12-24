const { assertCheckpointPersisted } = require("../shared/pipeline-checkpoint-contract.js");

function createIngestCheckpointManager(context = {}) {
  let checkpoint = context.checkpointData && typeof context.checkpointData === "object"
    ? cloneRecord(context.checkpointData)
    : {};
  checkpoint.ingestMaterials = checkpoint.ingestMaterials && typeof checkpoint.ingestMaterials === "object"
    ? checkpoint.ingestMaterials
    : {};
  let pendingSave = Promise.resolve();
  let failureRevision = 0;
  let lastFailure;
  let persistenceUncertain = false;

  function patchMaterial(key, patch = {}) {
    if (!key || !patch || typeof patch !== "object") return Promise.resolve();
    if (persistenceUncertain) return Promise.reject(lastFailure);
    const requestedPatch = cloneRecord(patch);
    const expectedFailureRevision = failureRevision;
    const operation = pendingSave.then(async () => {
      if (expectedFailureRevision !== failureRevision) throw lastFailure;
      const next = {
        ...checkpoint,
        ingestMaterials: {
          ...checkpoint.ingestMaterials,
          [key]: {
            ...(checkpoint.ingestMaterials[key] || {}),
            ...requestedPatch,
            updatedAt: new Date().toISOString()
          }
        }
      };
      let persistenceResponded = false;
      try {
        if (typeof context.checkpoint === "function") {
          const result = await context.checkpoint({ ingestMaterials: cloneRecord(next.ingestMaterials) });
          persistenceResponded = true;
          assertCheckpointPersisted(result);
        }
        checkpoint = next;
        context.checkpointData = { ...(context.checkpointData || {}), ingestMaterials: cloneRecord(next.ingestMaterials) };
      } catch (error) {
        // A thrown transport error may follow a committed write. Require a fresh
        // durable read instead of replacing that unknown result with an old snapshot.
        persistenceUncertain ||= !persistenceResponded || error.code === "conflict";
        failureRevision += 1;
        lastFailure = error;
        throw error;
      }
    });
    pendingSave = operation.then(() => undefined, () => undefined);
    return operation;
  }

  return {
    getMaterial(key) { return cloneRecord(checkpoint.ingestMaterials[key] || {}); },
    patchMaterial
  };
}

function buildIngestMaterialCheckpointKey(material = {}, index = 0, buildSourceFingerprint = null) {
  const fingerprint = typeof buildSourceFingerprint === "function" ? buildSourceFingerprint(material) : "";
  if (fingerprint) return `material_${fingerprint}`;
  return `material_${index}`;
}

function buildCompanyResearchGroupCheckpoint(researchPlan = {}, existing = {}) {
  const existingGroups = existing.groups && typeof existing.groups === "object" ? existing.groups : {};
  const planGroups = Array.isArray(researchPlan.groups) ? researchPlan.groups : [];
  const planQueries = Array.isArray(researchPlan.queries) ? researchPlan.queries : [];
  const groups = {};
  for (const group of planGroups) {
    const key = String(group.key || group.label || "").trim();
    if (!key) continue;
    const previous = existingGroups[key] || {};
    const queries = planQueries
      .filter((item) => item.group === key || item.section === group.label)
      .map((item) => item.query || item)
      .filter(Boolean);
    groups[key] = {
      key,
      label: group.label || key,
      fields: Array.isArray(group.fields) ? group.fields : [],
      priority: Number(group.priority || 0),
      planStatus: group.status || "",
      status: previous.status || (group.status === "sufficient" ? "sufficient" : "planned"),
      reason: group.reason || "",
      queryCount: queries.length,
      queries,
      attempts: Number(previous.attempts || 0),
      sourceIds: Array.isArray(previous.sourceIds) ? previous.sourceIds : [],
      updatedAt: previous.updatedAt || new Date().toISOString()
    };
  }
  return {
    version: 1,
    status: Object.values(groups).every((group) => group.status === "sufficient") ? "sufficient" : "planned",
    groups,
    updatedAt: new Date().toISOString()
  };
}

function markCompanyResearchGroupsAnalyzed(groupCheckpoint = {}, { sourceId = "", draftId = "", draft = null } = {}) {
  const groups = {};
  for (const [key, group] of Object.entries(groupCheckpoint.groups || {})) {
    const terminal = group.status === "sufficient" || group.status === "failed";
    const output = assessGroupOutput(group.fields, draft);
    groups[key] = {
      ...group,
      status: terminal && output.status !== "missing" ? group.status : "analyzed",
      outputStatus: output.status,
      missingOutputFields: output.missingFields,
      sourceIds: sourceId ? Array.from(new Set([...(group.sourceIds || []), sourceId])) : (group.sourceIds || []),
      draftId: draftId || group.draftId || "",
      updatedAt: new Date().toISOString()
    };
  }
  return {
    ...groupCheckpoint,
    status: Object.values(groups).every((group) => group.status === "sufficient" || group.status === "analyzed") ? "analyzed" : (groupCheckpoint.status || "planned"),
    groups,
    updatedAt: new Date().toISOString()
  };
}

function assessGroupOutput(fields = [], draft = null) {
  const normalizedFields = Array.isArray(fields)
    ? fields.map((field) => String(field || "").trim()).filter(Boolean)
    : [];
  if (!draft || !normalizedFields.length) return { status: "unknown", missingFields: [] };
  const missingFields = normalizedFields.filter((field) => !String(
    draft.sections?.[field]
    || draft.formattedSections?.[field]
    || ""
  ).trim());
  return {
    status: missingFields.length === 0
      ? "complete"
      : (missingFields.length === normalizedFields.length ? "missing" : "partial"),
    missingFields
  };
}

function summarizeCompanyResearchGroupProgress(groupCheckpoint = {}) {
  const groups = Object.values(groupCheckpoint.groups || {});
  if (!groups.length) return null;
  const active = groups
    .filter((group) => !["sufficient", "analyzed", "failed"].includes(group.status))
    .sort((a, b) => Number(b.priority || 0) - Number(a.priority || 0))[0]
    || groups.find((group) => group.status === "failed")
    || groups.find((group) => group.status === "analyzed")
    || groups[0];
  const doneCount = groups.filter((group) => ["sufficient", "analyzed"].includes(group.status)).length;
  const failedCount = groups.filter((group) => group.status === "failed").length;
  return {
    key: active.key || "",
    label: active.label || active.key || "",
    status: active.status || "",
    doneCount,
    failedCount,
    totalCount: groups.length,
    summary: `${doneCount}/${groups.length}${failedCount ? `，失败 ${failedCount}` : ""}`
  };
}

function cloneRecord(record) {
  return record ? JSON.parse(JSON.stringify(record)) : null;
}

module.exports = {
  createIngestCheckpointManager,
  buildIngestMaterialCheckpointKey,
  buildCompanyResearchGroupCheckpoint,
  markCompanyResearchGroupsAnalyzed,
  summarizeCompanyResearchGroupProgress
};
