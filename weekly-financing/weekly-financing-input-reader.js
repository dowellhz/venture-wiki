"use strict";

function createPostgresWeeklyFinancingInputReader({ store } = {}) {
  async function read() {
    // The reporting worker intentionally owns a small shared pool. Read these
    // independent snapshots sequentially so job lease/checkpoint writes always
    // retain connection capacity while a large snapshot query is in flight.
    const entries = await store.readEntriesByType("公司");
    const financingRadar = await store.readFinancingRadarState();
    const usCompanyRadar = await store.readUsCompanyRadarState();
    const usCompanies = await store.readUsCompanyRecords();
    const sourceIds = [...new Set(entries.flatMap((entry) => entry.sourceIds || []))];
    const sources = [];
    // Bound source hydration rather than loading drafts, reports and all raw
    // sources through the full application snapshot on a small shared pool.
    for (let offset = 0; offset < sourceIds.length; offset += 100) {
      sources.push(...await store.readSourcesByIds(sourceIds.slice(offset, offset + 100)));
    }
    return { entries, sources, financingRadar, usCompanyRadar, usCompanies };
  }
  return { read };
}

module.exports = { createPostgresWeeklyFinancingInputReader };
