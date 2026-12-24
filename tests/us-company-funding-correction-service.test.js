"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createUsCompanyFundingCorrectionService
} = require("../us-company/funding/funding-correction-service.js");

const SOURCE_A = "https://www.magicschool.ai/blog-posts/announcing-magicschools-15m-series-a-raise";
const SOURCE_B = "https://www.magicschool.ai/blog-posts/series-b-fundraise-for-teacher-ai";

test("funding correction replaces an aggregate pseudo-event with sourced rounds", async () => {
  const writes = [];
  const audits = [];
  const relations = [];
  const service = createUsCompanyFundingCorrectionService({
    now: () => "2026-08-13T10:00:00.000Z",
    store: {
      readUsCompanyById: async () => ({
        id: "magic_school",
        title: "MagicSchool AI",
        status: "已发布",
        fundingFactsVersion: 1,
        fundingClaims: [{ id: "old" }],
        canonicalFundingEvents: [{ amount: "$63M" }]
      }),
      readUsCompanySources: async () => [{ url: SOURCE_A }, { url: SOURCE_B }],
      commitUsCompanyFundingCorrection: async (payload) => (writes.push(payload), {
        ok: true, versionNo: 6, sourceRevision: payload.company.fundingProjection.sourceRevision
      })
    },
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    enqueueRelationProjection: async (companyId, options) => (relations.push({ companyId, options }), { ok: true })
  });

  const result = await service.correct({
    companyId: "magic_school",
    cumulativeFundingAmount: "$65M",
    cumulativeFundingEvidence: { sourceUrl: "https://example.com/magic-total", quote: "$65M across seed, Series A and Series B" },
    fundingEvents: [
      { round: "Series A", amount: "$15M", sourceUrl: SOURCE_A, sourceStrength: "official" },
      { round: "Series B", amount: "$45M", sourceUrl: SOURCE_B, sourceStrength: "official" }
    ]
  }, { execute: true, actor: "test" });

  assert.equal(result.ok, true);
  assert.deepEqual(result.preview.rounds.map(({ round, amount }) => [round, amount]), [["A轮", "$15M"], ["B轮", "$45M"]]);
  assert.equal(writes[0].company.cumulativeFundingAmount, "$65M");
  assert.equal(writes[0].fundingBundle.canonicalEvents.length, 2);
  assert.equal(writes[0].version.snapshot.fundingFacts.canonicalEvents[0].amount, "$63M");
  assert.equal(audits[0].type, "us_company.funding.corrected");
  assert.equal(relations.length, 1);
});

test("funding correction refuses a round without a saved source", async () => {
  const service = createUsCompanyFundingCorrectionService({
    store: {
      readUsCompanyById: async () => ({ id: "magic_school" }),
      readUsCompanySources: async () => [{ url: SOURCE_A }]
    }
  });

  const result = await service.correct({
    companyId: "magic_school",
    fundingEvents: [{ round: "Series B", amount: "$45M", sourceUrl: SOURCE_B }]
  }, { execute: true });

  assert.equal(result.ok, false);
  assert.match(result.error, /source is not saved/);
});

test("funding correction dry-run builds a preview without writing", async () => {
  let writes = 0;
  const service = createUsCompanyFundingCorrectionService({
    store: {
      readUsCompanyById: async () => ({ id: "magic_school", title: "MagicSchool AI" }),
      readUsCompanySources: async () => [{ url: SOURCE_A }],
      commitUsCompanyFundingCorrection: async () => (writes += 1)
    }
  });

  const result = await service.correct({
    companyId: "magic_school",
    fundingEvents: [{ round: "Series A", amount: "$15M", sourceUrl: SOURCE_A }]
  });

  assert.equal(result.ok, true);
  assert.equal(result.execute, false);
  assert.equal(writes, 0);
});
