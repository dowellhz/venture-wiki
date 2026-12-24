"use strict";

const { planDiscoveryQueries } = require("./discovery-query-planner.js");

function createUsCompanyDiscoveryQueryPlanningService({
  store = null,
  now = () => new Date().toISOString()
} = {}) {
  async function plan(queries = [], options = {}) {
    const ledger = typeof store?.readDiscoveryQueryLedger === "function"
      ? await store.readDiscoveryQueryLedger().catch(() => [])
      : [];
    return planDiscoveryQueries(queries, ledger, {
      limit: options.limit,
      nowMs: Date.parse(now())
    });
  }

  async function recordRun(queries = [], pages = [], options = {}) {
    if (typeof store?.recordDiscoveryQueryRuns !== "function") return;
    const error = options instanceof Error ? options : options.error;
    const newEventCountByKey = options.newEventCountByKey || {};
    const queryKeysByText = new Map();
    for (const query of queries) {
      const queryText = normalizeQueryText(query.query);
      const key = String(query.key || "").trim();
      if (!queryText || !key) continue;
      queryKeysByText.set(queryText, [...(queryKeysByText.get(queryText) || []), key]);
    }
    const resultCountByKey = new Map();
    for (const page of pages) {
      const keys = new Set([
        ...(Array.isArray(page.queryKeys) ? page.queryKeys : []),
        page.queryKey,
        ...(queryKeysByText.get(normalizeQueryText(page.query)) || [])
      ].map((key) => String(key || "").trim()).filter(Boolean));
      for (const key of keys) {
        resultCountByKey.set(key, (resultCountByKey.get(key) || 0) + 1);
      }
    }
    await store.recordDiscoveryQueryRuns(queries.map((query) => ({
      queryKey: query.key,
      family: query.family || "",
      queryText: query.query || "",
      resultCount: resultCountByKey.get(query.key) || 0,
      newEventCount: Number(newEventCountByKey[query.key] || 0),
      failed: Boolean(error),
      lastRunAt: now()
    })));
  }

  return { plan, recordRun };
}

function normalizeQueryText(value = "") {
  return String(value || "").replace(/\s+/g, " ").trim().toLowerCase();
}

module.exports = { createUsCompanyDiscoveryQueryPlanningService };
