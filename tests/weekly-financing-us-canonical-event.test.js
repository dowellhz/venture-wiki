const test = require("node:test");
const assert = require("node:assert/strict");

const {
  collectWeeklyFinancingEvents
} = require("../weekly-financing/weekly-financing-data-service.js");

test("weekly financing prefers matched company canonical financing over stale US radar fields", () => {
  const events = collectWeeklyFinancingEvents({
    usCompanyRadar: {
      candidates: [{
        id: "ndotlight_candidate",
        nameEn: "NdotLight",
        fundingDate: "2026-08-11",
        fundingRound: "Later Stage VC",
        fundingAmount: "$15B",
        investors: ["Stale Investor"],
        sourceUrl: "https://example.com/stale-radar-source",
        status: "published_new",
        publishedUsCompanyId: "us_ndotlight"
      }]
    },
    usCompanies: [{
      id: "us_ndotlight",
      title: "NdotLight Holdings",
      status: "已发布",
      canonicalFundingEvents: [{
        date: "2026-08-11",
        round: "Follow-on",
        amount: "KRW 15 billion",
        equityInvestors: [{ name: "Korea Development Bank", role: "lead" }],
        sourceRefs: [{ url: "https://example.com/canonical-company-source" }]
      }]
    }]
  }, { from: "2026-08-10", to: "2026-08-16", region: "overseas" });

  assert.equal(events.length, 1);
  assert.equal(events[0].financingDate, "2026-08-11");
  assert.equal(events[0].financingRound, "Follow-on");
  assert.equal(events[0].financingAmount, "KRW 15 billion");
  assert.deepEqual(events[0].investors, ["Korea Development Bank"]);
  assert.deepEqual(events[0].sourceUrls, [
    "https://example.com/canonical-company-source",
    "https://example.com/stale-radar-source"
  ]);
});

test("weekly financing keeps current US radar fields when matched company financing is outside the report window", () => {
  const events = collectWeeklyFinancingEvents({
    usCompanyRadar: {
      candidates: [{
        id: "current_candidate",
        nameEn: "Current AI",
        fundingDate: "2026-08-12",
        fundingRound: "Series B",
        fundingAmount: "$25M",
        sourceUrl: "https://example.com/current-round",
        status: "published_new",
        publishedUsCompanyId: "us_current"
      }]
    },
    usCompanies: [{
      id: "us_current",
      title: "Current AI",
      status: "已发布",
      canonicalFundingEvents: [{
        date: "2025-05-01",
        round: "Series A",
        amount: "$10M"
      }]
    }]
  }, { from: "2026-08-10", to: "2026-08-16", region: "overseas" });

  assert.equal(events.length, 1);
  assert.equal(events[0].financingRound, "Series B");
  assert.equal(events[0].financingAmount, "$25M");
});
