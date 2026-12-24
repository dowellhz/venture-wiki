"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createCompanyFundingParticipantReviewPlan,
  validateCompanyFundingParticipantReviewPlan
} = require("../company/company-funding-participant-review-plan.js");

const COMMIT = "a".repeat(40);
const entry = { id: "company_1", title: "RevComm" };
const events = [{ id: "event_1", round: "Series A", amount: "JPY 800 million" }];
const pages = [{
  url: "https://example.com/history",
  title: "History",
  text: "RevComm raised JPY 800 million in the first closing of its Series A round."
}];
const reviews = [{
  eventId: "event_1",
  decision: "repair",
  event: {
    id: "event_1",
    round: "Series A",
    amount: "JPY 800 million",
    transactionQualifier: "first closing"
  }
}];

test("company funding participant review plan binds approved AI output to its input and deployment", () => {
  const createdAt = "2026-07-27T10:00:00.000Z";
  const result = createCompanyFundingParticipantReviewPlan({
    entry,
    events,
    pages,
    reviews,
    deploymentCommit: COMMIT,
    createdAt
  });

  assert.equal(result.ok, true);
  const validation = validateCompanyFundingParticipantReviewPlan({
    plan: result.plan,
    entry,
    events,
    pages,
    deploymentCommit: COMMIT,
    now: Date.parse(createdAt) + 1000
  });
  assert.equal(validation.ok, true);
  assert.deepEqual(validation.reviews, reviews);
});

test("company funding participant review plan rejects stale input, tampering, and unresolved reviews", () => {
  const createdAt = "2026-07-27T10:00:00.000Z";
  const result = createCompanyFundingParticipantReviewPlan({
    entry,
    events,
    pages,
    reviews,
    deploymentCommit: COMMIT,
    createdAt
  });

  assert.equal(validateCompanyFundingParticipantReviewPlan({
    plan: result.plan,
    entry,
    events: [{ ...events[0], amount: "JPY 700 million" }],
    pages,
    deploymentCommit: COMMIT,
    now: Date.parse(createdAt) + 1000
  }).ok, false);
  assert.equal(validateCompanyFundingParticipantReviewPlan({
    plan: { ...result.plan, companyName: "Changed" },
    entry,
    events,
    pages,
    deploymentCommit: COMMIT,
    now: Date.parse(createdAt) + 1000
  }).ok, false);
  assert.equal(createCompanyFundingParticipantReviewPlan({
    entry,
    events,
    pages,
    reviews: [{ ...reviews[0], decision: "unresolved" }],
    deploymentCommit: COMMIT,
    createdAt
  }).ok, false);
});
