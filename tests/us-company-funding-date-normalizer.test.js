"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { compareFundingDates, normalizeFundingDate } = require("../shared-company/funding/funding-date-normalizer.js");

test("funding dates normalize Chinese and ISO precision without inventing a day", () => {
  assert.deepEqual(normalizeFundingDate("2026年7月9日"), {
    value: "2026-07-09", precision: "day", qualifier: "", sortKey: "2026-07-09"
  });
  assert.deepEqual(normalizeFundingDate("2026年7月"), {
    value: "2026-07", precision: "month", qualifier: "", sortKey: "2026-07-01"
  });
  assert.deepEqual(normalizeFundingDate("2025年中"), {
    value: "2025-06", precision: "period", qualifier: "中", sortKey: "2025-06-01"
  });
  assert.deepEqual(normalizeFundingDate("2026"), {
    value: "2026", precision: "year", qualifier: "", sortKey: "2026-01-01"
  });
  assert.deepEqual(normalizeFundingDate("May 28, 2026"), {
    value: "2026-05-28", precision: "day", qualifier: "", sortKey: "2026-05-28"
  });
  assert.deepEqual(normalizeFundingDate("Aug 12, 2026"), {
    value: "2026-08-12", precision: "day", qualifier: "", sortKey: "2026-08-12"
  });
  assert.deepEqual(normalizeFundingDate("2026/8/12"), {
    value: "2026-08-12", precision: "day", qualifier: "", sortKey: "2026-08-12"
  });
});

test("funding date comparison orders mixed formats chronologically and keeps unknown dates conservative", () => {
  assert.equal(compareFundingDates("2026年2月", "2026-07-01") < 0, true);
  assert.equal(compareFundingDates("", "2026-07-01") < 0, true);
  assert.equal(compareFundingDates("not disclosed", "2026-07-01") < 0, true);
});
