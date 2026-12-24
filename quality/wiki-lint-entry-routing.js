"use strict";
const { resolveAutoApprovalQualityProfile } = require("../shared/entry-auto-approval-quality-profile.js");

async function readLintEntryRoutes(readRouting, entryIds, signal) {
  const routes = [];
  try {
    for (let offset = 0; offset < entryIds.length; offset += 100) {
      signal?.throwIfAborted();
      const page = await readRouting?.(entryIds.slice(offset, offset + 100));
      signal?.throwIfAborted();
      if (!Array.isArray(page)) return null;
      routes.push(...page);
    }
  } catch {
    signal?.throwIfAborted();
    return null;
  }
  signal?.throwIfAborted();
  return routes;
}
function resolveLintEntryRoute(routes, entryId) {
  const matches = Array.isArray(routes) ? routes.filter(route => route.entryId === entryId) : [];
  const route = matches.length === 1 ? matches[0] : null;
  const ids = new Set(Array.isArray(route?.entry?.sourceIds) ? route.entry.sourceIds : []);
  const sources = route?.sources;
  if (!route || !ids.size || !Array.isArray(sources) || sources.length !== ids.size
    || new Set(sources.map(source => source?.id)).size !== ids.size || sources.some(source => !ids.has(source?.id))) {
    return { kind: "blocked", reason: "routing_unavailable" };
  }
  if (route.linked) return { kind: "radar", reason: "durable_radar_task" };
  if (resolveAutoApprovalQualityProfile({ draft: route.entry, sources }) === "financing_radar") {
    return { kind: "blocked", reason: "candidate_identity_required" };
  }
  return { kind: "ordinary", reason: "" };
}
module.exports = { readLintEntryRoutes, resolveLintEntryRoute };
