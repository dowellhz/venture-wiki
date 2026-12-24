"use strict";
const { readLintEntryRoutes, resolveLintEntryRoute } = require("./wiki-lint-entry-routing.js");

function createWikiLintAuditRoutingService({ store, directReview }) {
  async function reviewCompanyFactConflicts(items = [], context = {}) {
    if (context.modelCallBudget) return directReview.reviewCompanyFactConflicts(items, context);
    context.signal?.throwIfAborted();
    const ordinary = [];
    const deferred = [];
    const routes = await readLintEntryRoutes(store?.readFactAuditRouting?.bind(store), items.map(item => item.entry?.id || item.entryId), context.signal);
    for (const item of items) {
      const entryId = item.entry?.id || item.entryId;
      const route = resolveLintEntryRoute(routes, entryId);
      if (route.kind === "ordinary") ordinary.push(item);
      else deferred.push({ entryId, auditState: route.kind === "radar" ? "deferred" : "blocked",
        reason: route.kind === "radar" ? "durable_radar_audit" : route.reason });
    }
    const reviews = ordinary.length ? await directReview.reviewCompanyFactConflicts(ordinary, context) : [];
    return [...reviews, ...deferred];
  }
  return { reviewCompanyFactConflicts };
}
module.exports = { createWikiLintAuditRoutingService };
