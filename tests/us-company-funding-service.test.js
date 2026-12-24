"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createUsCompanyFundingService } = require("../us-company/funding/us-company-funding-service.js");

test("canonical funding projection replaces stale Quaise financing investors", () => {
  const service = createUsCompanyFundingService();
  const company = service.apply({
    id: "quaiase",
    title: "Quaise Energy",
    fundingEvents: [
      { date: "2024-03-12", round: "Series A1", amount: "$21M", investors: "Prelude Ventures, Safar Partners", sourceUrl: "https://www.quaise.energy/a1", sourceStrength: "official" },
      { date: "2026-07-07", round: "Series B", amount: "$134M", investors: "Prelude Ventures, JERA, Idemitsu, Safar Partners", sourceUrl: "https://www.quaise.com/b", sourceStrength: "official" }
    ],
    sections: { 融资历史: "旧的错误表格" },
    formattedSections: {
      融资历史: { kind: "financingData", rounds: [
        { date: "2022年6月", round: "A轮", investors: "扩大" },
        { date: "2026年7月", round: "B轮", investors: "首次关闭" }
      ] }
    }
  });

  assert.equal(company.canonicalFundingEvents.length, 2);
  assert.match(company.sections.融资历史, /Prelude Ventures、JERA、Idemitsu、Safar Partners/);
  assert.doesNotMatch(company.sections.融资历史, /扩大|首次关闭/);
  const latest = company.formattedSections.融资历史.rounds.find((round) => round.round === "B轮");
  assert.equal(latest.investors, "Prelude Ventures、JERA、Idemitsu、Safar Partners");
});

test("canonical funding projection clears stale top-level and intro financing fields", () => {
  const result = createUsCompanyFundingService().apply({
    id: "elevenlabs",
    fundingDate: "2026-08-10T15:07:08.000Z",
    fundingRound: "Pre-seed",
    fundingAmount: "$500 million",
    investors: "stale investor",
    fundingEvents: [
      { date: "2022-01-01", round: "Pre-seed", amount: "$2 million", sourceUrl: "https://example.com/pre-seed" },
      { date: "2026-02-04", amount: "$500 million", investors: "Sequoia Capital", sourceUrl: "https://example.com/latest" }
    ],
    companyIntroData: {
      financing: {
        latestRound: "Pre-seed",
        content: "时间：2026-08-10；轮次：种子轮；金额：$500 million"
      }
    }
  });

  assert.equal(result.fundingDate, "2026-02-04");
  assert.equal(result.fundingRound, "");
  assert.equal(result.fundingAmount, "$500 million");
  assert.equal(result.investors, "Sequoia Capital");
  assert.equal(result.companyIntroData.financing.latestRound, "");
  assert.match(result.companyIntroData.financing.content, /时间：2026-02-04/);
  assert.doesNotMatch(result.companyIntroData.financing.content, /2026-08-10|种子轮/);
  assert.equal(result.companyIntroData.financing.sourceRevision, result.fundingProjection.sourceRevision);
});

test("canonical funding projection preserves a semantically equivalent API round label", () => {
  const result = createUsCompanyFundingService().apply({
    id: "series_d",
    fundingRound: "Series D",
    fundingEvents: [{ round: "Series D", amount: "$20M", sourceUrl: "https://example.com/d" }]
  });

  assert.equal(result.fundingRound, "Series D");
  assert.equal(result.companyIntroData.financing.latestRound, "D轮");
});

test("funding projection revision is stable and invalidates when facts change", () => {
  const service = createUsCompanyFundingService();
  const base = { id: "acme", fundingEvents: [{ date: "2026-01-01", round: "Series A", amount: "$10M", investors: "Fund A", sourceUrl: "https://example.com/funding" }] };
  const first = service.apply(base);
  const same = service.apply(base);
  const changed = service.apply({ ...base, fundingEvents: [{ ...base.fundingEvents[0], amount: "$12M" }] });

  assert.equal(first.fundingProjection.sourceRevision, same.fundingProjection.sourceRevision);
  assert.notEqual(first.fundingProjection.sourceRevision, changed.fundingProjection.sourceRevision);
  assert.match(changed.sections.融资历史, /\$12M/);
});

test("funding service keeps cumulative totals out of canonical financing rounds", () => {
  const result = createUsCompanyFundingService().apply({
    id: "magic-school",
    fundingEvents: [
      { date: "2024-07-06", round: "Series A", amount: "$15M", sourceUrl: "https://magicschool.ai/series-a" },
      { date: "2025-02-11", round: "Series B", amount: "$45M", sourceUrl: "https://magicschool.ai/series-b" },
      { amount: "$65M", amountScope: "cumulative", sourceUrl: "https://example.com/magic-total" }
    ]
  });

  assert.deepEqual(result.formattedSections.融资历史.rounds.map(({ round, amount }) => [round, amount]), [
    ["A轮", "$15M"],
    ["B轮", "$45M"]
  ]);
  assert.equal(result.fundingClaims.some((claim) => claim.value === "$65M"), false);
});

test("funding projection revision invalidates when investor entity type changes", () => {
  const service = createUsCompanyFundingService();
  const fundingEvent = {
    date: "2026-01-01",
    round: "Series A",
    investors: "Kunal Shah",
    investorEntities: [{ name: "Kunal Shah", entityType: "unknown", role: "participant" }],
    sourceUrl: "https://example.com/funding"
  };
  const unknown = service.apply({ id: "acme", fundingEvents: [fundingEvent] });
  const person = service.apply({
    id: "acme",
    fundingEvents: [{ ...fundingEvent, investorEntities: [{ ...fundingEvent.investorEntities[0], entityType: "person" }] }]
  });

  assert.notEqual(unknown.fundingProjection.sourceRevision, person.fundingProjection.sourceRevision);
  assert.equal(person.formattedSections.融资历史.rounds[0].investorEntities[0].entityType, "person");
});

test("mixed funding date formats select the actual latest sourced round", () => {
  const result = createUsCompanyFundingService().apply({
    id: "anthropic",
    fundingEvents: [
      { date: "2026年2月", round: "Series G", amount: "$30B", sourceUrl: "https://example.com/g" },
      { date: "2026-07-01", round: "Series H", amount: "$65B", sourceUrl: "https://example.com/h" }
    ]
  });

  assert.equal(result.formattedSections.本轮融资.rounds[0].date, "2026-07-01");
  assert.equal(result.formattedSections.本轮融资.rounds[0].round, "H轮");
  assert.deepEqual(result.formattedSections.融资历史.rounds.map((round) => round.date), ["2026-02", "2026-07-01"]);
});

test("canonical projection orders financing history by round without changing the latest financing", () => {
  const result = createUsCompanyFundingService().apply({
    id: "round_order",
    fundingEvents: [
      { date: "2022-03-01", round: "Series A", amount: "$8M", sourceUrl: "https://example.com/a" },
      { date: "2025-02-01", round: "Seed", amount: "$3M", sourceUrl: "https://example.com/seed" }
    ]
  });

  assert.deepEqual(result.formattedSections.融资历史.rounds.map((round) => round.round), ["种子轮", "A轮"]);
  assert.equal(result.formattedSections.本轮融资.rounds[0].round, "种子轮");
  assert.equal(result.formattedSections.本轮融资.rounds[0].date, "2025-02-01");
});

test("pending funding fields without evidence stay reviewable but are excluded from published projections", () => {
  const result = createUsCompanyFundingService().apply({
    id: "legacy",
    fundingEvents: [{ date: "2025年5月", round: "Series A", amount: "$10M", reviewStatus: "unresolved" }]
  });

  assert.equal(result.fundingClaims.every((claim) => claim.status === "pending"), true);
  assert.equal(result.canonicalFundingEvents.length, 1);
  assert.equal(result.sections.本轮融资, "");
  assert.equal(result.sections.融资历史, "");
  assert.equal(result.formattedSections.融资历史, undefined);
});

test("incomplete investor review does not hide verified financing fields", () => {
  const result = createUsCompanyFundingService().apply({
    id: "partial_review",
    fundingEvents: [{
      date: "2026-05-28", round: "Series H", amount: "$65B",
      investors: [{ name: "Unverified Fund", entityType: "unknown" }],
      sourceUrl: "https://example.com/funding", investorReviewStatus: "unresolved"
    }]
  });
  const investorClaim = result.fundingClaims.find((claim) => claim.fieldKey === "investors");
  assert.equal(investorClaim.status, "pending");
  assert.equal(result.formattedSections.融资历史.rounds[0].date, "2026-05-28");
  assert.equal(result.formattedSections.融资历史.rounds[0].amount, "$65B");
  assert.deepEqual(result.formattedSections.融资历史.rounds[0].investorEntities, []);
});

test("authoritative legacy investor claims gain unknown type without name guessing", () => {
  const result = createUsCompanyFundingService().build({
    id: "legacy",
    fundingFactsVersion: 1,
    fundingClaims: [{
      id: "claim_1",
      fieldKey: "investors",
      status: "accepted",
      value: [{ id: "investor_1", name: "Kunal Shah", normalizedName: "kunal shah", role: "participant" }],
      metadata: { fundingEventKey: "event_1", eventType: "financing_round" }
    }]
  });

  assert.equal(result.claims[0].value[0].entityType, "unknown");
  assert.equal(result.canonicalEvents[0].investors[0].entityType, "unknown");
});

test("funding claims keep investors as typed entities", () => {
  const result = createUsCompanyFundingService().build({
    id: "acme",
    fundingEvents: [{
      date: "2026-01",
      round: "Series A",
      investors: "ignored compatibility text",
      investorEntities: [
        { name: "Fund A", entityType: "organization", role: "lead" },
        { name: "Kunal Shah", entityType: "person", role: "participant" }
      ],
      transactionQualifier: "first close"
    }]
  });
  const investorClaim = result.claims.find((claim) => claim.fieldKey === "investors");
  assert.deepEqual(investorClaim.value.map((item) => item.name), ["Fund A", "Kunal Shah"]);
  assert.deepEqual(investorClaim.value.map((item) => item.entityType), ["organization", "person"]);
  assert.match(investorClaim.value[0].id, /^investor_/);
  assert.equal(investorClaim.value[0].role, "lead");
  assert.equal(result.canonicalEvents[0].transactionQualifier, "first close");
});

test("migrated empty funding facts do not re-import legacy display text", () => {
  const result = createUsCompanyFundingService().apply({
    id: "us_empty",
    fundingFactsVersion: 1,
    fundingClaims: [],
    sections: { 本轮融资: "时间：2026年；轮次：B轮；投资方：错误旧值", 融资历史: "错误旧值" },
    formattedSections: { 融资历史: { kind: "financingData", rounds: [{ round: "B轮", investors: "错误旧值" }] } }
  });
  assert.deepEqual(result.canonicalFundingEvents, []);
  assert.equal(result.sections.融资历史, "");
  assert.equal(result.formattedSections.融资历史, undefined);
});

test("profile financing supplements matching events without creating duplicate rounds", () => {
  const result = createUsCompanyFundingService().build({
    id: "us_quaise",
    fundingEvents: [{ date: "2026-07-07", round: "Series B", amount: "$134M", investors: "Prelude Ventures, JERA" }],
    companyIntroData: { financing: { rounds: [{ round: "Series B (initial close)", amount: "$134,000,000", investors: "Prelude Ventures, JERA", valuation: "$1B" }] } }
  });
  assert.equal(result.canonicalEvents.length, 1);
  assert.equal(result.canonicalEvents[0].valuation, "$1B");
  assert.deepEqual(result.canonicalEvents[0].investors.map((item) => item.name), ["Prelude Ventures", "JERA"]);
});

test("runtime funding service ignores legacy display projection when structured facts exist", () => {
  const result = createUsCompanyFundingService().build({
    id: "us_history",
    fundingEvents: [{ date: "2026-07-07", round: "Series B", amount: "$134M", investors: "Fund A" }],
    formattedSections: {
      本轮融资: {
        kind: "financingData",
        rounds: [{ date: "2026年7月", round: "B轮", amount: "$134,000,000", investors: "Fund A", useOfFunds: "建设示范项目" }]
      },
      融资历史: {
        kind: "financingData",
        rounds: [
          { date: "2022年2月", round: "A轮", amount: "$40M", investors: "Fund Seed" },
          { date: "2026年7月", round: "B轮（首次关闭）", amount: "$134,000,000", investors: "Fund A" }
        ]
      }
    }
  });

  assert.equal(result.canonicalEvents.length, 1);
  assert.equal(result.canonicalEvents[0].round, "B轮");
  assert.equal(result.canonicalEvents[0].useOfFunds, undefined);
  assert.equal(result.claims.some((claim) => claim.metadata?.sourceOrigin === "legacy_projection"), false);
});

test("runtime funding service rejects legacy-only display data after v3 cutover", () => {
  assert.throws(() => createUsCompanyFundingService().build({
    id: "us_legacy_only",
    formattedSections: { 融资历史: { kind: "financingData", rounds: [{ round: "A轮" }] } }
  }), (error) => error.code === "US_FUNDING_SCHEMA_UNSUPPORTED");
});

test("structured funding event overrides a matching legacy investor label", () => {
  const result = createUsCompanyFundingService().build({
    id: "us_investors",
    fundingEvents: [{ date: "2026-07-07", round: "Series B", amount: "$134M", investors: "Prelude Ventures, JERA" }],
    formattedSections: {
      融资历史: {
        kind: "financingData",
        rounds: [{ date: "2026年7月", round: "B轮（首次关闭）", amount: "$134,000,000", investors: "首次关闭" }]
      }
    }
  });

  assert.equal(result.canonicalEvents.length, 1);
  assert.deepEqual(result.canonicalEvents[0].investors.map((item) => item.name), ["Prelude Ventures", "JERA"]);
  assert.doesNotMatch(result.projection.sections.融资历史, /首次关闭/);
});

test("same round and amount from multiple sources reconcile into one canonical event", () => {
  const result = createUsCompanyFundingService().build({
    id: "us_sail",
    fundingEvents: [
      { date: "2026-06-25", round: "seed and series a", amount: "$80M", investors: "Sequoia Capital, Kleiner Perkins", sourceUrl: "https://news.example/one" },
      { round: "seed and series a", amount: "$80,000,000", investors: "Sequoia Capital, Kleiner Perkins", sourceUrl: "https://news.example/two" }
    ]
  });

  assert.equal(result.canonicalEvents.length, 1);
  assert.equal(result.canonicalEvents[0].date, "2026-06-25");
  assert.equal(result.canonicalEvents[0].sourceRefs.length, 2);
});

test("canonical funding keeps participant roles separate and projects debt explicitly", () => {
  const sourceRef = {
    url: "https://example.com/revcomm",
    title: "RevComm financing",
    quote: "Equity investment came from Growth Fund and debt financing from Example Bank."
  };
  const result = createUsCompanyFundingService().apply({
    id: "revcomm",
    fundingEvents: [{
      date: "2026-07-01",
      round: "Series B",
      amount: "JPY 3.35B",
      transactionQualifier: "first closing",
      equityInvestors: [{
        name: "Growth Fund",
        financingRole: "equity_investor",
        sourceRefs: [sourceRef]
      }],
      debtProviders: [{
        name: "Example Bank",
        financingRole: "debt_provider",
        sourceRefs: [sourceRef]
      }],
      sourceRefs: [sourceRef],
      participantReviewStatus: "reviewed"
    }]
  });
  const event = result.canonicalFundingEvents[0];
  const round = result.formattedSections.融资历史.rounds[0];

  assert.deepEqual(event.equityInvestors.map((item) => item.name), ["Growth Fund"]);
  assert.deepEqual(event.debtProviders.map((item) => item.name), ["Example Bank"]);
  assert.equal(round.investors, "Growth Fund");
  assert.equal(round.debtProviders, "Example Bank");
  assert.match(result.sections.融资历史, /交易阶段：first closing/);
  assert.match(result.sections.融资历史, /债务资金方：Example Bank/);
});

test("canonical funding isolates a participant assigned to conflicting financing roles", () => {
  const result = createUsCompanyFundingService().apply({
    id: "role-conflict",
    fundingEvents: [{
      round: "Series A",
      equityInvestors: [{ name: "Mixed Capital" }],
      debtProviders: [{ name: "Mixed Capital" }],
      sourceUrl: "https://example.com/conflict",
      participantReviewStatus: "reviewed"
    }]
  });
  const event = result.canonicalFundingEvents[0];

  assert.equal(event.reviewStatus, "conflict");
  assert.equal(event.fieldEvidence.equityInvestors.projectionEligible, false);
  assert.equal(event.fieldEvidence.debtProviders.projectionEligible, false);
  assert.equal(result.formattedSections.融资历史.rounds[0].investors, "");
  assert.equal(result.formattedSections.融资历史.rounds[0].debtProviders, "");
});
