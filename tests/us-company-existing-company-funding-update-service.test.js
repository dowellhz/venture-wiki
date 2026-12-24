"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  buildCandidateFundingEvents,
  createUsCompanyExistingFundingUpdateService
} = require("../us-company/existing-company-funding-update-service.js");

test("existing company funding updater atomically appends a source-backed radar event", async () => {
  const commits = [];
  const audits = [];
  const relationQueue = [];
  const service = createUsCompanyExistingFundingUpdateService({
    store: {
      readUsCompanyById: async () => ({
        id: "us_acme",
        title: "Acme AI",
        status: "已发布",
        fundingEvents: [{ round: "Seed", amount: "$5M", sourceUrl: "https://news.test/seed" }]
      }),
      commitUsCompanyRadarFundingUpdate: async (payload) => {
        commits.push(payload);
        return { ok: true, companyId: "us_acme", sourceRevision: "funding:3:series-a" };
      }
    },
    enqueueRelationProjection: async (companyId, options) => {
      relationQueue.push({ companyId, options });
      return { ok: true, task: { id: "relation_task_1" } };
    },
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    now: () => "2026-08-05T00:00:00.000Z"
  });
  const result = await service.updateFromCandidate({
    id: "candidate_acme_series_a",
    linkedEntryId: "us_acme",
    nameEn: "Acme AI",
    fundingEvents: [{
      date: "2026-08-04",
      round: "Series A",
      amount: "$20M",
      investors: "Example Ventures",
      sourceUrl: "https://news.test/series-a",
      sourceTitle: "Acme AI raises $20M Series A"
    }],
    sourceMaterials: [{
      sourceUrl: "https://news.test/series-a",
      text: "Acme AI raised $20M in a Series A led by Example Ventures."
    }]
  });

  assert.equal(result.ok, true);
  assert.equal(result.updated, true);
  assert.equal(commits.length, 1);
  assert.equal(commits[0].company.fundingEvents.length, 2);
  assert.equal(commits[0].source.url, "https://news.test/series-a");
  assert.equal(commits[0].version.source, "us_company_radar_funding_update");
  assert.equal(audits[0].type, "us_company.radar.existing_funding_updated");
  assert.deepEqual(relationQueue, [{
    companyId: "us_acme",
    options: { actor: "US radar", sourceRevision: "funding:3:series-a" }
  }]);
  assert.equal(result.contentRelations.task.id, "relation_task_1");
});

test("existing company funding updater does not write a duplicate event", async () => {
  let commits = 0;
  const event = { round: "Series A", amount: "$20M", sourceUrl: "https://news.test/series-a" };
  const service = createUsCompanyExistingFundingUpdateService({
    store: {
      readUsCompanyById: async () => ({ id: "us_acme", title: "Acme AI", fundingEvents: [event] }),
      commitUsCompanyRadarFundingUpdate: async () => { commits += 1; }
    }
  });
  const result = await service.updateFromCandidate({
    id: "candidate_acme",
    linkedEntryId: "us_acme",
    fundingEvents: [event]
  });

  assert.equal(result.ok, true);
  assert.equal(result.updated, false);
  assert.equal(commits, 0);
});

test("existing company funding updater rejects events without public provenance", () => {
  assert.deepEqual(buildCandidateFundingEvents({
    fundingEvents: [{ amount: "$10M", round: "Seed", sourceUrl: "" }]
  }), []);
});
