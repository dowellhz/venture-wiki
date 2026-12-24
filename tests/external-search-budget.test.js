"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { createExternalSearchBudget } = require("../crawler/external-search-budget.js");
const {
  createExternalSearchObservationService,
  resolveScopeLimits
} = require("../crawler/external-search-observation-service.js");

test("external search budget reports overruns without blocking work", () => {
  const budget = createExternalSearchBudget({
    limits: { queries: 1, hydratedPages: 1 }
  });

  budget.observe("queries", 2);
  budget.observe("hydratedPages", 3);

  const snapshot = budget.snapshot();
  assert.equal(snapshot.mode, "observe");
  assert.equal(snapshot.wouldBlock, true);
  assert.deepEqual(snapshot.exceeded, [
    { metric: "queries", value: 2, limit: 1 },
    { metric: "hydratedPages", value: 3, limit: 1 }
  ]);
  assert.equal(snapshot.usage.queries, 2);
});

test("external search observation records one baseline event for an owned budget", async () => {
  const events = [];
  let now = 100;
  const service = createExternalSearchObservationService({
    audit: { record: async (event, payload) => events.push({ event, payload }) },
    limits: { queries: 1, hydratedPages: 1 },
    now: () => now
  });

  const result = await service.run({
    scope: "configured_search",
    subject: "Acme AI",
    queries: [{
      query: "Acme AI funding",
      researchGroup: "financing"
    }]
  }, async (context) => {
    context.externalSearchBudget.observe("queries", 1);
    context.externalSearchBudget.observe("hydratedPages", 2);
    now = 145;
    return {
      providers: ["BingDirect"],
      pages: [{
        url: "https://example.com/funding",
        provider: "BingDirect",
        rawText: "funding evidence"
      }]
    };
  });

  assert.equal(result.pages.length, 1);
  assert.equal(events.length, 1);
  assert.equal(events[0].event, "crawler.external_search.baseline");
  assert.equal(events[0].payload.scope, "configured_search");
  assert.equal(events[0].payload.queryCount, 1);
  assert.equal(events[0].payload.uniqueResultUrls, 1);
  assert.equal(events[0].payload.elapsedMs, 45);
  assert.equal(events[0].payload.budget.wouldBlock, true);
});

test("external search observation applies scope-specific query limits to actual work", async () => {
  const events = [];
  const service = createExternalSearchObservationService({
    audit: { record: async (event, payload) => events.push({ event, payload }) },
    limits: { queries: 3, providerCalls: 12 },
    limitsByScope: {
      company_research: { queries: 5, providerCalls: 20 }
    }
  });

  await service.run({
    scope: "company_research",
    subject: "Biota",
    queries: Array.from({ length: 8 }, (_, index) => ({ query: `Biota query ${index + 1}` }))
  }, async (context) => {
    context.externalSearchBudget.observe("queries", 5);
    context.externalSearchBudget.observe("providerCalls", 10);
    return { pages: [] };
  });

  assert.equal(events[0].payload.queryCount, 5);
  assert.equal(events[0].payload.budget.limits.queries, 5);
  assert.equal(events[0].payload.budget.wouldBlock, false);
  assert.deepEqual(resolveScopeLimits(
    { queries: 3, providerCalls: 12 },
    { company_research: { queries: 5 } },
    "company_research"
  ), { queries: 5, providerCalls: 12 });
});

test("external search observation reuses an inherited budget without closing its run", async () => {
  const events = [];
  const inherited = createExternalSearchBudget();
  const service = createExternalSearchObservationService({
    audit: { record: async (event, payload) => events.push({ event, payload }) }
  });

  await service.run({
    scope: "nested",
    queries: [{ query: "nested query" }],
    context: { externalSearchBudget: inherited }
  }, async (context) => {
    assert.equal(context.externalSearchBudget, inherited);
    context.externalSearchBudget.observe("providerCalls");
    return { pages: [] };
  });

  assert.equal(inherited.snapshot().usage.providerCalls, 1);
  assert.equal(events.length, 0);
});

test("external search observation keeps the search result when baseline persistence fails", async () => {
  const progress = [];
  const service = createExternalSearchObservationService({
    audit: { record: async () => { throw new Error("audit unavailable"); } }
  });

  const result = await service.run({
    scope: "configured_search",
    subject: "Acme",
    queries: [{ query: "Acme profile" }],
    context: { reportProgress: (event) => progress.push(event) }
  }, async () => ({ pages: [{ url: "https://example.com/acme" }] }));

  assert.equal(result.pages.length, 1);
  assert.equal(progress[0].stage, "external-search-observability");
  assert.match(progress[0].detail, /audit unavailable/);
});
