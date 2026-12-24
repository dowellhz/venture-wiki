const assert = require("node:assert/strict");
const test = require("node:test");

const {
  COMPANY_DIRECTORY_PAGE_SIZE,
  INDUSTRY_DIRECTORY_PAGE_SIZE,
  getDirectoryPageSize
} = require("../shared/directory-pagination.js");

test("company and overseas company directories share a fifteen-item page size", () => {
  assert.equal(COMPANY_DIRECTORY_PAGE_SIZE, 15);
});

test("industry directory uses fifteen items while other generic directories keep ten", () => {
  assert.equal(INDUSTRY_DIRECTORY_PAGE_SIZE, 15);
  assert.equal(getDirectoryPageSize("行业"), 15);
  assert.equal(getDirectoryPageSize("速递"), 10);
});
