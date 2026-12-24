"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  companyReferenceUrl,
  resolveWeeklyCompanyReference
} = require("../weekly-financing/company-reference.js");
const { collectWeeklyFinancingEvents } = require("../weekly-financing/weekly-financing-data-service.js");

test("weekly company references keep wiki entries independent from report region", () => {
  const reference = resolveWeeklyCompanyReference({
    region: "OVERSEAS",
    companyRefType: "wiki_entry",
    companyRefId: "entry_corma",
    entryId: "entry_corma"
  });

  assert.deepEqual(reference, {
    companyRefType: "wiki_entry",
    companyRefId: "entry_corma"
  });
  assert.equal(
    companyReferenceUrl(reference),
    "/?view=wiki&entry=entry_corma&type=%E5%85%AC%E5%8F%B8"
  );
});

test("weekly company references recover persisted radar entries before region fallback", () => {
  const reference = resolveWeeklyCompanyReference({
    region: "OVERSEAS",
    entryId: "entry_corma",
    radarEntryId: "entry_corma"
  });

  assert.equal(reference.companyRefType, "wiki_entry");
  assert.equal(reference.companyRefId, "entry_corma");
});

test("weekly company references preserve native overseas company links", () => {
  const reference = resolveWeeklyCompanyReference({
    region: "OVERSEAS",
    publishedUsCompanyId: "us_acme"
  });

  assert.equal(reference.companyRefType, "us_company");
  assert.equal(companyReferenceUrl(reference), "/?view=us&usCompany=us_acme");
});

test("domestic radar events routed overseas retain their wiki entry reference", () => {
  const events = collectWeeklyFinancingEvents({
    financingRadar: {
      candidates: [{
        id: "corma_like",
        companyName: "Corma Like",
        financingDate: "2026-08-12",
        round: "种子轮",
        amount: "6000万美元",
        summary: "Corma Like 是一家总部位于美国的网络安全公司。",
        sourceUrl: "https://www.itjuzi.com/investevent/example",
        autoIngestStatus: "succeeded",
        publishedEntryId: "entry_corma_like"
      }]
    }
  }, {
    from: "2026-08-10",
    to: "2026-08-16",
    region: "overseas"
  });

  assert.equal(events.length, 1);
  assert.equal(events[0].region, "OVERSEAS");
  assert.equal(events[0].companyRefType, "wiki_entry");
  assert.equal(events[0].companyRefId, "entry_corma_like");
});
