"use strict";

const DOMAIN_DEFINITIONS = Object.freeze([
  { key: "company", required: true, staleDays: 30 },
  { key: "leadership", required: true, staleDays: 60 },
  { key: "industry", required: true, staleDays: 90 },
  { key: "papers", required: false, staleDays: 180 },
  { key: "recentDevelopments", required: true, staleDays: 14 }
]);

function createMeetingPrepResearchPlanService({ now = () => new Date().toISOString() } = {}) {
  function buildPlan({ request = {}, internalKnowledge = {} } = {}) {
    const domains = DOMAIN_DEFINITIONS.map((definition) => {
      const value = internalKnowledge[definition.key];
      const updatedAt = value?.updatedAt || value?.generatedAt || "";
      const state = classifyKnowledge(value, updatedAt, definition.staleDays, now());
      return {
        ...definition,
        state,
        updatedAt,
        shouldResearch: state !== "fresh",
        reason: reasonForState(state, definition.key)
      };
    });
    return {
      version: 1,
      companyId: request.companyId || internalKnowledge.company?.id || "",
      companyName: request.companyName || internalKnowledge.company?.title || "",
      generatedAt: now(),
      domains,
      gaps: domains.filter((item) => item.state !== "fresh").map((item) => ({
        domain: item.key,
        severity: item.required ? "warn" : "info",
        reason: item.reason
      }))
    };
  }
  return { buildPlan };
}

function classifyKnowledge(value, updatedAt, staleDays, currentTime) {
  if (!hasUsableValue(value)) return "missing";
  if (!updatedAt) return "stale";
  const age = new Date(currentTime).getTime() - new Date(updatedAt).getTime();
  if (!Number.isFinite(age)) return "stale";
  return age > staleDays * 86400000 ? "stale" : "fresh";
}

function hasUsableValue(value) {
  if (Array.isArray(value)) return value.length > 0;
  return Boolean(value && typeof value === "object" && Object.keys(value).length);
}

function reasonForState(state, key) {
  if (state === "missing") return `${key} knowledge is missing`;
  if (state === "stale") return `${key} knowledge is stale or has no freshness timestamp`;
  return `${key} knowledge is fresh`;
}

module.exports = { DOMAIN_DEFINITIONS, createMeetingPrepResearchPlanService };
