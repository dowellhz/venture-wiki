"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  fundingClaimsFromEvents
} = require("../shared-company/funding/funding-claim-model.js");
const {
  normalizeFundingAmount
} = require("../shared-company/funding/funding-amount-normalizer.js");

test("shared funding claims keep entity type, date precision, source lineage and currency status", () => {
  const claims = fundingClaimsFromEvents({
    id: "company-1",
    type: "公司",
    fundingEvents: [{
      date: "2026年7月",
      round: "Series A",
      amount: "400M",
      investors: "Example Ventures",
      sourceRefs: [{
        sourceId: "source-1",
        sourceTitle: "融资公告",
        sourcePath: "https://example.com/funding",
        quote: "完成 400M Series A 融资"
      }]
    }]
  });
  const date = claims.find((claim) => claim.fieldKey === "date");
  const amount = claims.find((claim) => claim.fieldKey === "amount");

  assert.equal(date.entityType, "公司");
  assert.equal(date.value, "2026-07");
  assert.equal(date.metadata.datePrecision, "month");
  assert.equal(date.sourceRefs[0].url, "https://example.com/funding");
  assert.equal(amount.value, "400M");
  assert.equal(amount.metadata.amountCurrency, "");
  assert.equal(amount.metadata.amountCurrencyStatus, "missing");
});

test("funding amount normalizer preserves raw values and never guesses missing currency", () => {
  assert.deepEqual(normalizeFundingAmount("400M"), {
    raw: "400M",
    currency: "",
    currencyStatus: "missing",
    normalizedValue: ""
  });
  assert.deepEqual(normalizeFundingAmount("$400M"), {
    raw: "$400M",
    currency: "USD",
    currencyStatus: "known",
    normalizedValue: "USD:400000000"
  });
  assert.deepEqual(normalizeFundingAmount("4亿元人民币"), {
    raw: "4亿元人民币",
    currency: "CNY",
    currencyStatus: "known",
    normalizedValue: "CNY:400000000"
  });
});

test("shared funding claims isolate field-level review failures", () => {
  const claims = fundingClaimsFromEvents({
    id: "company-1",
    type: "公司",
    fundingEvents: [{
      date: "2026-07",
      round: "Series A",
      amount: "JPY 800 million",
      reviewStatus: "reviewed",
      fieldReviewStatuses: { date: "pending" },
      sourceUrl: "https://example.com/funding"
    }]
  });

  assert.equal(claims.find((claim) => claim.fieldKey === "date").status, "pending");
  assert.equal(claims.find((claim) => claim.fieldKey === "round").status, "accepted");
  assert.equal(claims.find((claim) => claim.fieldKey === "amount").status, "accepted");
});
