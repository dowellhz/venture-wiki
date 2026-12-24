"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  parseArgs,
  readStoredEvidencePages,
  selectTargets
} = require("../scripts/review-company-funding-participants.js");

test("company funding participant review is dry-run and bounded by default", () => {
  assert.deepEqual(parseArgs(["--name", "RevComm"]), {
    execute: false,
    all: false,
    ids: [],
    names: ["RevComm"],
    limit: 50,
    expectedCommit: "",
    planFile: ""
  });
  assert.throws(() => parseArgs(["--execute", "--all"]), /explicit --id or --name/);
  assert.throws(() => parseArgs(["--execute", "--id", "one", "--limit", "21"]), /at most 20/);
});

test("company funding participant review parses the exact deployment commit", () => {
  const commit = "a".repeat(40);
  assert.equal(parseArgs([
    "--execute",
    "--id",
    "one",
    "--limit",
    "1",
    "--expected-commit",
    commit
  ]).expectedCommit, commit);
  assert.equal(parseArgs([
    "--dry-run",
    "--name",
    "RevComm",
    "--plan-file",
    "/tmp/revcomm-plan.json",
    "--expected-commit",
    commit
  ]).planFile, "/tmp/revcomm-plan.json");
  assert.throws(() => parseArgs([
    "--dry-run",
    "--name",
    "RevComm",
    "--plan-file",
    "/tmp/revcomm-plan.json"
  ]), /exact --expected-commit/);
});

test("company funding participant review selects explicit targets", () => {
  const companies = [
    { id: "one", title: "RevComm" },
    { id: "two", title: "Other" }
  ];
  assert.deepEqual(selectTargets(companies, parseArgs(["--name", "revcomm"])).map((item) => item.id), ["one"]);
  assert.deepEqual(selectTargets(companies, parseArgs(["--id", "two"])).map((item) => item.id), ["two"]);
});

test("company funding participant review prioritizes event-linked stored evidence without discarding archived candidates", async () => {
  const pages = await readStoredEvidencePages({
    readSourcesByIds: async () => [{
      id: "source_1",
      url: "https://example.com/revcomm?utm_source=test",
      title: "RevComm financing",
      rawText: "RevComm announced a Series B financing with named equity and debt participants."
    }, {
      id: "source_2",
      url: "https://example.com/unrelated",
      rawText: "Unrelated source content that must not be supplied to the review model."
    }]
  }, {
    sourceIds: ["source_1", "source_2"]
  }, [{
    sourceRefs: [{ url: "https://example.com/revcomm" }]
  }]);

  assert.equal(pages.length, 2);
  assert.equal(pages[0].title, "RevComm financing");
  assert.equal(pages[1].url, "https://example.com/unrelated");
});

test("company funding participant review expands archived public pages", async () => {
  const pages = await readStoredEvidencePages({
    readSourcesByIds: async () => [{
      id: "source_container",
      title: "RevComm research",
      parsedText: "Container summary without a standalone URL.",
      publicPages: [{
        url: "https://www.revcomm.com/en/company/history/",
        title: "RevComm History",
        rawText: "Raised 800 million yen in the first closing of the Series A round."
      }, {
        url: "https://example.com/series-b",
        rawMarkdown: "RevComm completed the first close of Series B through equity and debt financing."
      }]
    }]
  }, {
    sourceIds: ["source_container"]
  }, []);

  assert.deepEqual(pages.map((page) => page.url), [
    "https://www.revcomm.com/en/company/history/",
    "https://example.com/series-b"
  ]);
  assert.match(pages[0].text, /first closing/);
});

test("company funding participant review bounds stored evidence after prioritization", async () => {
  const publicPages = Array.from({ length: 25 }, (_, index) => ({
    url: `https://example.com/page-${index}`,
    rawText: `RevComm archived evidence page ${index} with enough content for review.`
  }));
  const pages = await readStoredEvidencePages({
    readSourcesByIds: async () => [{
      id: "source_container",
      publicPages
    }]
  }, {
    sourceIds: ["source_container"]
  }, [{
    sourceRefs: [{ url: "https://example.com/page-24" }]
  }]);

  assert.equal(pages.length, 20);
  assert.equal(pages[0].url, "https://example.com/page-24");
  assert.equal(pages.some((page) => page.url === "https://example.com/page-18"), true);
  assert.equal(pages.some((page) => page.url === "https://example.com/page-19"), false);
});
