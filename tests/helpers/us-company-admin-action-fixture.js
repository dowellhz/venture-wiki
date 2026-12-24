"use strict";

const { createUsCompanyAdminCandidateActionService } = require("../../us-company/admin-candidate-action-service.js");
const { createUsCompanyAdminScanConfigService } = require("../../us-company/admin-scan-config-service.js");

function createScanConfigFixture(overrides = {}) {
  let radar = { config: {}, candidates: [], runs: [] };
  const writes = [];
  const audits = [];
  const service = createUsCompanyAdminScanConfigService({
    readRadarState: async () => radar,
    writeRadarState: async (next) => { radar = next; writes.push(next); },
    getStatus: async () => ({ ok: true }),
    audit: { record: async (type, detail) => audits.push({ type, detail }) },
    crawlerService: null,
    discoveryService: { discover: async () => ({ candidates: [], sourceResults: [] }) },
    enrichCandidateList: async (items) => items,
    enrichPendingCandidates: async (payload) => ({ ok: true, payload }),
    applyAutomation: async (items) => ({
      candidates: items,
      linked: 0,
      published: 0,
      archived: 0,
      changed: false
    }),
    ...overrides
  });
  return {
    service,
    writes,
    audits,
    getRadar: () => radar,
    setRadar: (value) => { radar = value; }
  };
}

function createCandidateActionFixture({
  candidates = [],
  store = {},
  canPublish = true,
  publish = null,
  publishedMatcher = null
} = {}) {
  let radar = { config: { lowConfidenceRetentionDays: 7 }, candidates, runs: [] };
  const writes = [];
  const audits = [];
  const service = createUsCompanyAdminCandidateActionService({
    readRadarState: async () => radar,
    writeRadarState: async (next) => { radar = next; writes.push(next); },
    getStatus: async () => ({ ok: true, candidates: radar.candidates }),
    audit: { record: async (type, detail) => audits.push({ type, detail }) },
    postgresWikiStore: store,
    canPublishNatively: () => canPublish,
    publishCandidateNatively: publish || (async () => ({ companyId: "us-created" })),
    isCandidatePublishedToUsCompany: publishedMatcher
      || ((candidate, companyId) => candidate.publishedUsCompanyId === companyId)
  });
  return { service, writes, audits, getRadar: () => radar };
}

module.exports = {
  createCandidateActionFixture,
  createScanConfigFixture
};
