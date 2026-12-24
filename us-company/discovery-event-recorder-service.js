"use strict";

const {
  createDiscoveryEvent
} = require("./discovery-event-model.js");
const {
  createDiscoveryEntityCandidate
} = require("./discovery-entity-candidate-model.js");

function createUsCompanyDiscoveryEventRecorder({
  eventStore = null,
  audit = { record: async () => {} },
  now = () => new Date().toISOString(),
  id
} = {}) {
  async function recordItems(items = [], source = {}, context = {}) {
    if (typeof eventStore?.upsertDiscoveryEvent !== "function") {
      return { enabled: false, observed: items.length, stored: 0, failed: 0 };
    }
    const observedAt = context.discoveredAt || now();
    const uniqueEvents = dedupeEvents(items.map((item) => createDiscoveryEvent({
      sourceUrl: item.link || item.url || "",
      sourceTitle: item.title || "",
      sourcePublishedAt: item.publishedAt || "",
      sourceId: source.id || "",
      companyName: item.companyName || item.nameEn || "",
      queryKey: item.queryKey || "",
      query: item.query || "",
      discoveredAt: observedAt,
      evidence: buildDiscoveryEvidence(item)
    }, { now, id })));
    let stored = 0;
    let inserted = 0;
    const insertedByQueryKey = {};
    const failures = [];
    for (const event of uniqueEvents) {
      if (!event.eventKey) continue;
      try {
        const write = await eventStore.upsertDiscoveryEvent(event);
        stored += 1;
        if (write?.inserted) {
          inserted += 1;
          if (event.queryKey) {
            insertedByQueryKey[event.queryKey] = (insertedByQueryKey[event.queryKey] || 0) + 1;
          }
        }
      } catch (error) {
        failures.push({
          eventKey: event.eventKey,
          sourceUrl: event.sourceUrl,
          error: error?.message || String(error)
        });
      }
    }
    const result = {
      enabled: true,
      observed: items.length,
      unique: uniqueEvents.length,
      stored,
      inserted,
      insertedByQueryKey,
      failed: failures.length
    };
    await audit.record("us_company.discovery.shadow_record", {
      sourceId: source.id || "",
      discoveryRunId: context.discoveryRunId || "",
      ...result,
      failures: failures.slice(0, 3)
    }).catch(() => {});
    return result;
  }

  async function recordCandidates(candidates = [], context = {}) {
    if (typeof eventStore?.upsertDiscoveryEntityCandidate !== "function") {
      return { enabled: false, observed: candidates.length, stored: 0, failed: 0 };
    }
    let stored = 0;
    let failed = 0;
    for (const candidate of candidates) {
      const entity = createDiscoveryEntityCandidate(candidate, { now, id });
      if (!entity.entityKey) continue;
      try {
        await eventStore.upsertDiscoveryEntityCandidate(entity);
        stored += 1;
      } catch {
        failed += 1;
      }
    }
    const result = { enabled: true, observed: candidates.length, stored, failed };
    await audit.record("us_company.discovery.entity_shadow_record", {
      discoveryRunId: context.discoveryRunId || "",
      ...result
    }).catch(() => {});
    return result;
  }

  return { recordCandidates, recordItems };
}

function buildDiscoveryEvidence(item = {}) {
  const sourceUrl = item.link || item.url || "";
  return [
    item.title ? { field: "source_title", quote: item.title, sourceUrl } : null,
    item.summary ? { field: "source_summary", quote: item.summary, sourceUrl } : null
  ].filter(Boolean);
}

function dedupeEvents(events = []) {
  const byKey = new Map();
  for (const event of events) {
    if (!event.eventKey || byKey.has(event.eventKey)) continue;
    byKey.set(event.eventKey, event);
  }
  return Array.from(byKey.values());
}

module.exports = {
  createUsCompanyDiscoveryEventRecorder,
  dedupeEvents
};
