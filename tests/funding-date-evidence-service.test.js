"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  extractFundingDateMentions,
  fundingDatesCompatible,
  hasFundingDateEvidence
} = require("../shared-company/funding/funding-date-evidence-service.js");

test("funding date evidence matches equivalent English, ISO, and Chinese formats", () => {
  const text = "Ivan Mehta February 4, 2026. The company said today it raised $500 million in financing.";
  assert.equal(hasFundingDateEvidence("2026-02-04", [text]), true);
  assert.equal(hasFundingDateEvidence("2026年2月4日", [text]), true);
  assert.equal(fundingDatesCompatible("2026-02", "February 4, 2026"), true);
  assert.deepEqual(extractFundingDateMentions("Funding announced Aug 12, 2026."), [{
    text: "Aug 12, 2026",
    index: 18,
    normalized: { value: "2026-08-12", precision: "day", qualifier: "", sortKey: "2026-08-12" }
  }]);
});

test("funding date evidence requires financing context and equal-or-greater precision", () => {
  assert.equal(hasFundingDateEvidence("2026-02-04", [
    "The company launched a product on February 4, 2026."
  ]), false);
  assert.equal(hasFundingDateEvidence("2026-02-04", [
    "The company raised a Series B round in February 2026."
  ]), false);
  assert.equal(hasFundingDateEvidence("2026-02", [
    "The company raised a Series B round on February 4, 2026."
  ]), true);
});
