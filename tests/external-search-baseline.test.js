"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const {
  dedupePagesByUrl,
  diversifyPagesByQuery
} = require("../crawler/crawler-utils.js");

const fixturePath = path.join(__dirname, "fixtures", "external-search-p0-baseline.json");

test("external search P0 fixed baseline preserves current candidate ordering", () => {
  const fixture = JSON.parse(fs.readFileSync(fixturePath, "utf8"));
  assert.equal(fixture.version, 1);
  assert.ok(fixture.cases.length >= 2);

  for (const item of fixture.cases) {
    const selected = diversifyPagesByQuery(
      dedupePagesByUrl(item.pages),
      { rankByQueryRelevance: item.rankByQueryRelevance === true }
    ).slice(0, item.maxCandidatePages);
    assert.deepEqual(
      selected.map((page) => page.url),
      item.expectedUrls,
      item.id
    );
  }
});
