"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createUsCompanyProfileSourceCompletionService,
  evaluateProfileSourceCompletion
} = require("../us-company/profile-source-completion-service.js");
const {
  buildUsCompanySearchIdentityContext
} = require("../us-company/search-identity-context.js");
const {
  buildUsCompanyEnrichmentQueries
} = require("../us-company/search-query-builder.js");

const othello = {
  id: "us_othello",
  nameEn: "Othello",
  website: "https://www.othello.ai/",
  oneLinerEn: "AI sales coaching platform that provides real-time in-call guidance and automation for sales teams.",
  founders: ["Jared Zelman"],
  fundingAmount: "$6.85M",
  rejectedSourceAttempts: [{}, {}, {}, {}]
};

test("US search identity context derives stable domain, business and founder discriminators", () => {
  const identity = buildUsCompanySearchIdentityContext(othello);
  assert.equal(identity.companyHost, "othello.ai");
  assert.equal(identity.descriptor, "AI sales coaching platform");
  assert.equal(identity.founderQualifier, '"Jared Zelman"');

  const queries = buildUsCompanyEnrichmentQueries(othello);
  assert.match(queries.find((item) => item.key === "company_name").query, /"AI sales coaching platform"/);
  assert.match(queries.find((item) => item.key === "leadership").query, /"Jared Zelman"/);
  assert.match(queries.find((item) => item.key === "independent_news").query, /"othello\.ai"/);
});

test("US profile source completion refreshes ambiguous sparse profiles", async () => {
  const source = { url: "https://news.example/othello", text: "Othello raised funding." };
  const refreshed = { url: "https://profile.example/othello", text: "Othello customer profile." };
  const calls = [];
  const service = createUsCompanyProfileSourceCompletionService({
    sourceRefreshService: {
      refreshSources: async (payload) => {
        calls.push(payload);
        return {
          company: { ...payload.company, sourceUrls: [source.url, refreshed.url] },
          sources: [source, refreshed],
          addedSources: 1,
          searchedQueries: ["external_business"],
          providerPages: 3
        };
      }
    },
    now: () => "2026-08-07T00:00:00.000Z"
  });

  const result = await service.complete({ company: othello, sources: [source], context: { actor: "test" } });

  assert.equal(result.ok, true);
  assert.equal(result.status, "completed");
  assert.equal(result.addedSources, 1);
  assert.equal(result.sources.length, 2);
  assert.equal(calls.length, 1);
});

test("US profile source completion stays non-blocking and skips adequate source coverage", async () => {
  const sources = [1, 2, 3, 4].map((id) => ({ url: `https://example.com/${id}`, text: `Othello source ${id}` }));
  assert.equal(evaluateProfileSourceCompletion(othello, sources).reason, "source_coverage_sufficient");

  const service = createUsCompanyProfileSourceCompletionService({
    sourceRefreshService: { refreshSources: async () => { throw new Error("search timeout"); } }
  });
  const failed = await service.complete({ company: othello, sources: sources.slice(0, 1) });
  assert.equal(failed.ok, false);
  assert.equal(failed.status, "failed");
  assert.match(failed.error, /search timeout/);
  assert.equal(failed.sources.length, 1);
});

