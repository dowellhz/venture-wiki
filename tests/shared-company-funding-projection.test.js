"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createCompanyFundingService
} = require("../shared-company/funding/company-funding-service.js");

test("shared funding projection selects latest event by normalized date and keeps history by progression", () => {
  const result = createCompanyFundingService().apply({
    id: "company-1",
    type: "公司",
    fundingEvents: [
      { date: "2024年5月", round: "Seed", amount: "$3M", sourceUrl: "https://example.com/seed" },
      { date: "2026-01-02", round: "Series A", amount: "$12M", sourceUrl: "https://example.com/a" }
    ]
  });

  assert.deepEqual(result.formattedSections.融资历史.rounds.map((event) => event.round), ["种子轮", "A轮"]);
  assert.equal(result.formattedSections.本轮融资.rounds[0].round, "A轮");
  assert.equal(result.formattedSections.本轮融资.rounds[0].date, "2026-01-02");
  assert.equal(result.fundingProjection.kind, "company_funding_projection");
});

test("shared funding projection keeps an undated higher round as current over an older dated round", () => {
  const result = createCompanyFundingService().apply({
    id: "company-2",
    type: "公司",
    fundingEvents: [
      { date: "2024年9月", round: "Series B", amount: "$12M", sourceUrl: "https://example.com/b" },
      { round: "Series C", investors: "Growth Fund", sourceUrl: "https://example.com/c" }
    ]
  });

  assert.equal(result.formattedSections.本轮融资.rounds[0].round, "C轮");
  assert.equal(result.formattedSections.本轮融资.rounds[0].date, "");
  assert.match(result.sections.本轮融资, /轮次：C轮/);
});

test("shared funding service appends newly discovered events after facts version migration", () => {
  const service = createCompanyFundingService();
  const first = service.apply({
    id: "company-1",
    type: "公司",
    fundingEvents: [{
      date: "2024-01-01",
      round: "Seed",
      amount: "$3M",
      sourceUrl: "https://example.com/seed"
    }]
  });
  const second = service.apply({
    ...first,
    fundingEvents: [
      ...first.fundingEvents,
      {
        date: "2026-01-02",
        round: "Series A",
        amount: "$12M",
        sourceUrl: "https://example.com/a"
      }
    ]
  });

  assert.ok(second.fundingClaims.length > first.fundingClaims.length);
  assert.equal(second.canonicalFundingEvents.length, 2);
  assert.notEqual(second.fundingProjection.sourceRevision, first.fundingProjection.sourceRevision);
});

test("pending and conflicted funding fields remain canonical but do not overwrite projections", () => {
  const result = createCompanyFundingService().apply({
    id: "company-1",
    type: "公司",
    fundingEvents: [{
      date: "2026-01",
      round: "Series A",
      amount: "$12M",
      reviewStatus: "unresolved"
    }],
    sections: {
      本轮融资: "保留的已发布融资内容",
      融资历史: "保留的已发布融资历史"
    }
  }, { preserveLegacyIfEmpty: true });

  assert.equal(result.canonicalFundingEvents.length, 1);
  assert.equal(result.sections.本轮融资, "保留的已发布融资内容");
  assert.equal(result.sections.融资历史, "保留的已发布融资历史");
});

test("conflicted claims do not replace accepted funding facts", () => {
  const result = createCompanyFundingService().apply({
    id: "company-1",
    type: "公司",
    fundingFactsVersion: 1,
    fundingClaims: [{
      id: "accepted-round",
      entityId: "company-1",
      entityType: "公司",
      fieldKey: "round",
      status: "accepted",
      confidence: 0.8,
      value: "A轮",
      sourceRefs: [{ sourceId: "source-1" }],
      metadata: {
        fundingEventKey: "event-1",
        eventType: "financing_round",
        sourceOrigin: "structured_funding_event"
      }
    }, {
      id: "conflicted-round",
      entityId: "company-1",
      entityType: "公司",
      fieldKey: "round",
      status: "conflicted",
      confidence: 0.95,
      value: "天使轮",
      sourceRefs: [{ sourceId: "source-2" }],
      metadata: {
        fundingEventKey: "event-1",
        eventType: "financing_round",
        sourceOrigin: "structured_funding_event"
      }
    }]
  });

  assert.equal(result.canonicalFundingEvents[0].round, "A轮");
  assert.equal(result.formattedSections.本轮融资.rounds[0].round, "A轮");
});
