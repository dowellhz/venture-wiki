"use strict";

const { create: createPersonFactModel } = require("./model/person-fact-model.js");
const { areJsonValuesEqual } = require("../shared/json-value-equality.js");

const PERSON_DERIVED_CODES = Object.freeze({
  FACTS_INVALID: "person_derived.facts_invalid",
  PROFILE_MISSING: "person_derived.profile_missing",
  CURRENT_COMPANIES_STALE: "person_derived.current_companies_stale",
  COMPANY_RELATIONS_STALE: "person_derived.company_relations_stale",
  SECTION_RELATED_COMPANY_STALE: "person_derived.section_related_company_stale"
});

const personFactModel = createPersonFactModel();

function normalizePersonDerivedEntry(entry = {}) {
  if (!entry || entry.type !== "人物") return { value: entry, patch: {}, repairs: [], issues: [] };
  const issues = [];
  const repairs = [];
  if (entry.personFacts !== undefined && !Array.isArray(entry.personFacts)) {
    issues.push(issue(PERSON_DERIVED_CODES.FACTS_INVALID, "blocking", "personFacts", "personFacts must be an array."));
    return { value: entry, patch: {}, repairs, issues };
  }
  const rebuilt = personFactModel.rebuildPersonDerivedFields(entry);
  const patch = {};

  if (!entry.personProfile || typeof entry.personProfile !== "object") {
    patch.personProfile = rebuilt.personProfile || {};
    repairs.push(repair(PERSON_DERIVED_CODES.PROFILE_MISSING, "personProfile", entry.personProfile || null, patch.personProfile));
  } else {
    const profilePatch = {};
    compareProfileField("currentCompanies", entry.personProfile, rebuilt.personProfile, profilePatch, repairs, PERSON_DERIVED_CODES.CURRENT_COMPANIES_STALE);
    compareProfileField("companyRelations", entry.personProfile, rebuilt.personProfile, profilePatch, repairs, PERSON_DERIVED_CODES.COMPANY_RELATIONS_STALE);
    compareProfileField("workHistory", entry.personProfile, rebuilt.personProfile, profilePatch, repairs, PERSON_DERIVED_CODES.COMPANY_RELATIONS_STALE);
    if (Object.keys(profilePatch).length) patch.personProfile = { ...entry.personProfile, ...profilePatch };
  }

  const beforeRelated = String(entry.sections?.关联公司 || "");
  const afterRelated = String(rebuilt.sections?.关联公司 || "");
  if (afterRelated && beforeRelated !== afterRelated) {
    patch.sections = { ...(entry.sections || {}), 关联公司: afterRelated };
    repairs.push(repair(PERSON_DERIVED_CODES.SECTION_RELATED_COMPANY_STALE, "sections.关联公司", beforeRelated, afterRelated));
  }

  return { value: { ...entry, ...patch }, patch, repairs, issues };
}

function compareProfileField(field, beforeProfile = {}, afterProfile = {}, patch = {}, repairs = [], code) {
  const before = beforeProfile[field];
  const after = afterProfile?.[field];
  if (after === undefined) return;
  if (areJsonValuesEqual(before || null, after || null)) return;
  patch[field] = after;
  repairs.push(repair(code, `personProfile.${field}`, before || null, after || null));
}

function repair(code, path, before, after) {
  return { code, severity: "repairable", path, before, after, source: "personFacts", message: code };
}

function issue(code, severity, path, message, source = "personFacts") {
  return { code, severity, path, message, source };
}

module.exports = {
  PERSON_DERIVED_CODES,
  normalizePersonDerivedEntry
};
