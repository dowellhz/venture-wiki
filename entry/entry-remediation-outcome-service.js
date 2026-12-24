"use strict";

const {
  toSectionField
} = require("../company/entry-integration-public.js");
const {
  findDuplicateCompanySections
} = require("../shared-company/company-profile-quality-service.js");
const {
  comparableCompanySectionText
} = require("../shared/company-section-responsibility.js");

function buildEntryRemediationOutcome({
  previous = {},
  next = {},
  remediationPlan = {},
  generationState = {},
  supplemental = {}
} = {}) {
  const targetSections = resolveTargetSections(remediationPlan, supplemental);
  if (!targetSections.length) return null;
  const fieldOutcomes = targetSections.map((section) => buildFieldOutcome(
    section,
    previous.sections?.[section],
    next.sections?.[section]
  ));
  const targetSet = new Set(targetSections);
  const duplicatePairsBefore = targetDuplicatePairs(previous.sections, targetSet);
  const duplicatePairsAfter = targetDuplicatePairs(next.sections, targetSet);
  const reasonCodes = uniqueStrings(remediationPlan.reasonCodes);
  const changedTargetFields = fieldOutcomes
    .filter((item) => item.changed)
    .map((item) => item.field);
  const unchangedTargetFields = fieldOutcomes
    .filter((item) => !item.changed)
    .map((item) => item.field);
  const duplicateResolved = reasonCodes.includes("duplicate_profile_sections")
    && duplicatePairsBefore.length > 0
    && duplicatePairsAfter.length === 0;
  const generationStatus = String(generationState?.status || "complete").trim() || "complete";
  const retryReasons = [];
  if (reasonCodes.includes("duplicate_profile_sections") && duplicatePairsAfter.length) {
    retryReasons.push("duplicate_profile_sections_unresolved");
  }
  if (["degraded", "incomplete"].includes(generationStatus) && unchangedTargetFields.length) {
    retryReasons.push("targeted_generation_incomplete");
  }
  const qualityImproved = changedTargetFields.length > 0 || duplicateResolved;
  return {
    status: retryReasons.length
      ? (qualityImproved ? "partial" : "not_applied")
      : (qualityImproved ? "applied" : "searched_without_supported_update"),
    qualityImproved,
    requiresRetry: retryReasons.length > 0,
    retryReasons,
    generationStatus,
    targetFields: targetSections.map((section) => `sections.${section}`),
    changedTargetFields,
    unchangedTargetFields,
    fieldOutcomes,
    duplicatePairsBefore,
    duplicatePairsAfter,
    collectedSource: supplemental.source
      ? {
          sourceId: String(supplemental.source.id || ""),
          pages: Array.isArray(supplemental.source.publicPages)
            ? supplemental.source.publicPages.length
            : 0
        }
      : null
  };
}

function resolveTargetSections(remediationPlan = {}, supplemental = {}) {
  const explicitSections = Array.isArray(remediationPlan.targetSections)
    ? remediationPlan.targetSections
    : [];
  const profileFields = (Array.isArray(remediationPlan.targetFields)
    ? remediationPlan.targetFields
    : []).map(toSectionField);
  const searchedSections = (Array.isArray(supplemental.plan)
    ? supplemental.plan
    : []).map((item) => item?.section);
  return uniqueStrings([...explicitSections, ...profileFields, ...searchedSections])
    .map((field) => field.replace(/^sections\./, ""));
}

function buildFieldOutcome(section, before, after) {
  const beforeText = comparableCompanySectionText(before);
  const afterText = comparableCompanySectionText(after);
  return {
    field: `sections.${section}`,
    changed: beforeText !== afterText,
    beforePresent: Boolean(beforeText),
    afterPresent: Boolean(afterText),
    result: beforeText !== afterText
      ? (afterText ? "updated" : "cleared")
      : (afterText ? "retained" : "empty_after_research")
  };
}

function targetDuplicatePairs(sections = {}, targetSet = new Set()) {
  return findDuplicateCompanySections(sections || {})
    .filter((pair) => pair.some((section) => targetSet.has(section)));
}

function uniqueStrings(values = []) {
  return Array.from(new Set((Array.isArray(values) ? values : [values])
    .map((value) => String(value || "").trim())
    .filter(Boolean)));
}

module.exports = {
  buildEntryRemediationOutcome,
  resolveTargetSections
};
