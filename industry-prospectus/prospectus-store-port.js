"use strict";

const { Result } = require("../shared/result.js");

function createProspectusStorePort(store = null, { fallback = null } = {}) {
  const target = store || fallback;
  if (!target?.upsertProspectus) return fallback || {};
  return {
    upsertProspectus: (...args) => target.upsertProspectus(...args),
    readProspectusById: (...args) => target.readProspectusById?.(...args),
    upsertProspectusSource: (...args) => target.upsertProspectusSource(...args),
    listProspectusSources: (...args) => target.listProspectusSources?.(...args),
    replaceProspectusResearchBundle: (...args) => target.replaceProspectusResearchBundle?.(...args),
    readProspectusResearchBundle: (...args) => target.readProspectusResearchBundle?.(...args),
    findReusableProspectusSourceByUrl: (...args) => (
      typeof target.findReusableProspectusSourceByUrl === "function"
        ? target.findReusableProspectusSourceByUrl(...args)
        : Promise.resolve(null)
    )
  };
}

function createNoopProspectusStore() {
  const prospectuses = new Map();
  const sources = new Map();
  const researchBundles = new Map();
  return {
    async upsertProspectus(value) {
      prospectuses.set(value.id, { ...(prospectuses.get(value.id) || {}), ...value });
      return Result.ok({ prospectusId: value.id });
    },
    async readProspectusById(id) {
      return prospectuses.get(id) || null;
    },
    async upsertProspectusSource(value) {
      sources.set(value.id, { ...(sources.get(value.id) || {}), ...value });
      return Result.ok({ sourceId: value.id });
    },
    async listProspectusSources(prospectusId) {
      return Array.from(sources.values()).filter((source) => source.prospectusId === prospectusId);
    },
    async findReusableProspectusSourceByUrl(url) {
      const urls = new Set(Array.isArray(url) ? url : [url]);
      return Array.from(sources.values()).reverse().find((source) => (
        source.pdfRef && (urls.has(source.originalUrl) || urls.has(source.resolvedUrl))
      )) || null;
    },
    async replaceProspectusResearchBundle(prospectusId, dossier) {
      researchBundles.set(prospectusId, dossier);
      return Result.ok({ prospectusId });
    },
    async readProspectusResearchBundle(prospectusId) {
      return researchBundles.get(prospectusId) || null;
    }
  };
}

module.exports = {
  createProspectusStorePort,
  createNoopProspectusStore
};
