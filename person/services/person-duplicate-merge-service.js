const { Result } = require("../../shared/result.js");
const { mergeCommittedPersonEntry } = require("../model/person-entry-commit-merge.js");
const { syncPersonLinksToCompanies } = require("./company-people-link-service.js");

function createPersonDuplicateMergeService({
  postgresWikiStore,
  now = () => new Date().toISOString()
} = {}) {
  if (!postgresWikiStore) throw new Error("postgresWikiStore is required");

  async function mergeDuplicatePair({
    survivorId = "",
    duplicateId = "",
    decision = {},
    actor = "person-duplicate-merge-service",
    humanConfirmed = false,
    dryRun = true,
    force = false
  } = {}) {
    const safeSurvivorId = String(survivorId || "").trim();
    const safeDuplicateId = String(duplicateId || "").trim();
    if (!safeSurvivorId || !safeDuplicateId || safeSurvivorId === safeDuplicateId) {
      return Result.fail("survivorId and duplicateId are required");
    }

    const [survivor, duplicate, companyEntries] = await Promise.all([
      postgresWikiStore.readEntryById(safeSurvivorId),
      postgresWikiStore.readEntryById(safeDuplicateId),
      postgresWikiStore.readEntriesByType
        ? postgresWikiStore.readEntriesByType("公司")
        : postgresWikiStore.readClientState().then((state) => (state?.entries || []).filter((entry) => entry?.type === "公司"))
    ]);
    if (!survivor || !duplicate) return Result.fail("person pair not found");
    if (survivor.type !== "人物" || duplicate.type !== "人物") return Result.fail("person pair not found");
    if (!force && normalizePersonName(survivor.title) !== normalizePersonName(duplicate.title)) {
      return Result.fail("person names differ; pass force to merge");
    }
    if (!dryRun && isPublishedMerge(survivor, duplicate) && humanConfirmed !== true) {
      return Result.fail("Published entity merge requires explicit human confirmation", {
        code: "PERSON_MERGE_HUMAN_CONFIRMATION_REQUIRED"
      });
    }
    const entries = [survivor, duplicate, ...companyEntries];

    const reassignedDuplicate = reassignPersonEntryId(duplicate, survivor.id);
    const merged = finalizeMergedPerson(mergeCommittedPersonEntry(survivor, reassignedDuplicate), {
      survivor,
      duplicate,
      decision,
      now: now()
    });
    const nextState = {
      entries: entries.map((entry) => {
        if (entry?.id === survivor.id) return merged;
        if (entry?.id === duplicate.id) return null;
        if (entry?.type === "公司") return removeDuplicatePersonLinks(entry, duplicate.id);
        return entry;
      }).filter(Boolean)
    };
    const linkResult = syncPersonLinksToCompanies(nextState, merged, { now: merged.updatedAt, touchCompany: true });
    const changedCompanies = (linkResult.linkedCompanies || [])
      .concat(nextState.entries.filter((entry) => entry?.type === "公司" && companyHadDuplicateLink(entry, duplicate.id)))
      .filter(Boolean);

    const summary = {
      ok: true,
      dryRun,
      survivor: summarizePerson(merged),
      duplicate: summarizePerson(duplicate),
      mergedCompanyCount: merged.personProfile?.companyRelations?.length || 0,
      changedCompanyIds: Array.from(new Set(changedCompanies.map((entry) => entry.id).filter(Boolean))),
      decision: summarizeDecision(decision)
    };

    if (dryRun) return summary;

    const latestChangedCompanies = summary.changedCompanyIds
      .map((entryId) => nextState.entries.find((entry) => entry?.id === entryId))
      .filter(Boolean);
    if (typeof postgresWikiStore.commitPersonIdentityMerge !== "function") {
      return Result.fail("Atomic person identity merge repository unavailable");
    }
    const commit = await postgresWikiStore.commitPersonIdentityMerge({
      survivor: merged,
      duplicate,
      changedCompanies: latestChangedCompanies,
      actor,
      decision,
      decidedAt: now()
    });
    return commit?.ok
      ? { ...summary, commit }
      : Result.fail(commit?.error || "Person identity merge commit failed", commit || {});
  }

  return { mergeDuplicatePair };
}

function isPublishedMerge(survivor = {}, duplicate = {}) {
  return [survivor, duplicate].some((entry) => ["已发布", "published"].includes(String(entry?.status || "").trim()));
}

function finalizeMergedPerson(merged = {}, { survivor = {}, duplicate = {}, decision = {}, now = "" } = {}) {
  const survivorProfile = survivor.personProfile || {};
  const duplicateProfile = duplicate.personProfile || {};
  const next = {
    ...merged,
    id: survivor.id,
    title: survivor.title || merged.title || duplicate.title || "",
    summary: survivor.summary || merged.summary || duplicate.summary || "",
    updatedAt: now || merged.updatedAt || new Date().toISOString(),
    personProfile: {
      ...(merged.personProfile || {}),
      currentTitle: survivorProfile.currentTitle || merged.personProfile?.currentTitle || duplicateProfile.currentTitle || "",
      profileText: survivorProfile.profileText || merged.personProfile?.profileText || duplicateProfile.profileText || "",
      dataStatus: survivorProfile.dataStatus || duplicateProfile.dataStatus || merged.personProfile?.dataStatus || "enriched"
    },
    sections: {
      ...(merged.sections || {}),
      当前身份: survivor.sections?.当前身份 || merged.sections?.当前身份 || survivor.summary || "",
      人物简介: survivor.sections?.人物简介 || merged.sections?.人物简介 || survivorProfile.profileText || ""
    },
    versions: [{
      at: now || new Date().toISOString(),
      by: "AI 重复人物合并",
      reason: buildMergeReason({ survivor, duplicate, decision })
    }, ...(merged.versions || [])]
  };
  next.personProfile.companyRelations = normalizeMergedCompanyRelations(next.personProfile.companyRelations || []);
  next.personProfile.currentCompanies = mergeRelationCompanies(next.personProfile.currentCompanies || [], next.personProfile.companyRelations);
  next.sections.关联公司 = next.personProfile.currentCompanies.join("、");
  next.personFacts = (next.personFacts || []).map((fact) => ({ ...fact, personId: next.id }));
  next.evidence = (next.evidence || []).map((evidence) => ({ ...evidence, personId: next.id }));
  return next;
}

function normalizeMergedCompanyRelations(relations = []) {
  const byCompany = new Map();
  for (const relation of relations || []) {
    if (!relation) continue;
    const key = resolveRelationCompanyKey(relation, byCompany);
    if (!key) continue;
    const current = byCompany.get(key) || {};
    byCompany.set(key, {
      ...current,
      ...relation,
      companyId: current.companyId || relation.companyId || relation.companyEntryId || "",
      companyEntryId: current.companyEntryId || relation.companyEntryId || relation.companyId || "",
      companyName: current.companyName || relation.companyName || "",
      companyNames: mergeStringArrays(current.companyNames, relation.companyNames, relation.companyName),
      companyNameOptions: mergeStringArrays(current.companyNameOptions, relation.companyNameOptions, relation.companyNames, relation.companyName),
      role: preferRelationRole(current.role, relation.role),
      relationType: current.relationType === "current_role" || relation.relationType === "current_role" ? "current_role" : (relation.relationType || current.relationType || "")
    });
  }
  return Array.from(byCompany.values());
}

function resolveRelationCompanyKey(relation = {}, byCompany = new Map()) {
  const idKey = relationCompanyIdKey(relation);
  if (idKey) return idKey;
  const name = normalizeLookupName(relation.companyName || (relation.companyNames || [])[0] || "");
  if (!name) return "";
  for (const [key, current] of byCompany.entries()) {
    const names = mergeStringArrays(current.companyName, current.companyNames, current.companyNameOptions)
      .map(normalizeLookupName);
    if (names.includes(name)) return key;
  }
  return `name:${name}`;
}

function mergeRelationCompanies(currentCompanies = [], relations = []) {
  return mergeStringArrays(currentCompanies, relations.map((relation) => relation.companyName));
}

function relationCompanyIdKey(relation = {}) {
  const id = String(relation.companyEntryId || relation.companyId || "").trim();
  if (id) return `id:${id}`;
  return "";
}

function preferRelationRole(left = "", right = "") {
  const a = String(left || "").trim();
  const b = String(right || "").trim();
  if (!a) return b;
  if (!b) return a;
  return relationRoleScore(b) > relationRoleScore(a) ? b : a;
}

function relationRoleScore(role = "") {
  const text = String(role || "").replace(/\s+/g, "").trim();
  let score = Math.min(text.length, 40);
  if (/联合创始人/.test(text)) score += 20;
  else if (/创始人|Founder/i.test(text)) score += 12;
  if (/CEO|首席执行官/.test(text)) score += 10;
  if (/CTO|CFO|COO|董事长|总经理|负责人/.test(text)) score += 8;
  return score;
}

function mergeStringArrays(...arrays) {
  return Array.from(new Set(arrays.flatMap(splitList).map((item) => String(item || "").trim()).filter(Boolean)));
}

function splitList(value) {
  if (Array.isArray(value)) return value.flatMap(splitList);
  return String(value || "").split(/[、;,，；]/).map((item) => item.trim()).filter(Boolean);
}

function normalizeLookupName(value = "") {
  return String(value || "").replace(/\s+/g, "").trim().toLowerCase();
}

function reassignPersonEntryId(entry = {}, nextId = "") {
  const copy = JSON.parse(JSON.stringify(entry || {}));
  copy.id = nextId;
  copy.personFacts = (copy.personFacts || []).map((fact) => ({ ...fact, personId: nextId }));
  copy.evidence = (copy.evidence || []).map((evidence) => ({ ...evidence, personId: nextId }));
  return copy;
}

function removeDuplicatePersonLinks(company = {}, duplicateId = "") {
  if (!Array.isArray(company.peopleLinks) || !duplicateId) return company;
  const nextLinks = company.peopleLinks.filter((link) => String(link?.personEntryId || link?.personId || "") !== duplicateId);
  if (nextLinks.length === company.peopleLinks.length) return company;
  return { ...company, peopleLinks: nextLinks };
}

function companyHadDuplicateLink(company = {}, duplicateId = "") {
  return Array.isArray(company.peopleLinks)
    && company.peopleLinks.some((link) => String(link?.personEntryId || link?.personId || "") === duplicateId);
}

function buildMergeReason({ survivor = {}, duplicate = {}, decision = {} } = {}) {
  const reason = String(decision.reason || "").trim();
  return [
    `保留 ${survivor.id || survivor.title || "survivor"}，合并 ${duplicate.id || duplicate.title || "duplicate"}`,
    reason ? `AI 判断：${reason}` : ""
  ].filter(Boolean).join("；");
}

function summarizePerson(entry = {}) {
  return {
    id: entry.id || "",
    title: entry.title || "",
    role: entry.personProfile?.currentTitle || "",
    companies: entry.personProfile?.currentCompanies || [],
    relationCount: Array.isArray(entry.personProfile?.companyRelations) ? entry.personProfile.companyRelations.length : 0
  };
}

function summarizeDecision(decision = {}) {
  return {
    samePerson: Boolean(decision.samePerson),
    confidence: Number(decision.confidence || 0),
    recommendedAction: decision.recommendedAction || "",
    survivorId: decision.survivorId || "",
    reason: String(decision.reason || "").slice(0, 500)
  };
}

function normalizePersonName(value = "") {
  return String(value || "").replace(/\s+/g, "").trim().toLowerCase();
}

module.exports = {
  createPersonDuplicateMergeService,
  finalizeMergedPerson,
  reassignPersonEntryId,
  removeDuplicatePersonLinks,
  normalizeMergedCompanyRelations
};
