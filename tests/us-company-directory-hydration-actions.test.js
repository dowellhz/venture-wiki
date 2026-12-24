"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  buildDirectoryRequest
} = require("../frontend/us-company/directory-hydration-actions.js");

test("overseas category lists use server-side filtering and pagination", () => {
  const request = buildDirectoryRequest({
    directoryLayout: "list",
    directoryCategory: "AI 与智能化",
    directoryPage: 3,
    directorySearch: "agent",
    directoryFilter: "published"
  });
  const url = new URL(request.path, "http://localhost");

  assert.equal(url.searchParams.get("page"), "3");
  assert.equal(url.searchParams.get("pageSize"), "15");
  assert.equal(url.searchParams.get("category"), "AI 与智能化");
  assert.equal(url.searchParams.get("q"), "agent");
  assert.equal(url.searchParams.get("filter"), "published");
  assert.doesNotMatch(request.key, /bulk/);
});

test("overseas category cards request only a small preview page", () => {
  const request = buildDirectoryRequest({
    directoryLayout: "cards",
    directoryPage: 4
  });
  const url = new URL(request.path, "http://localhost");

  assert.equal(url.searchParams.get("page"), "1");
  assert.equal(url.searchParams.get("pageSize"), "5");
});
