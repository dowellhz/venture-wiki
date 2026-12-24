"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

test("ingest draft publish smoke parses custom test list", async () => {
  const { readOptions } = await import("../scripts/smoke-ingest-draft-publish-flow.mjs");

  const options = readOptions(["--tests", "tests/a.test.js,tests/b.test.js", "--json"], {});

  assert.equal(options.json, true);
  assert.deepEqual(options.testFiles, ["tests/a.test.js", "tests/b.test.js"]);
});

test("ingest draft publish smoke runs focused gate tests", async () => {
  const { INGEST_DRAFT_PUBLISH_TEST_FILES, runIngestDraftPublishGate } = await import("../scripts/smoke-ingest-draft-publish-flow.mjs");
  const calls = [];

  const result = runIngestDraftPublishGate({}, {
    runCommand(command, options) {
      calls.push({ command, options });
      return { status: 0 };
    }
  });

  assert.equal(result.ok, true);
  assert.deepEqual(calls[0].command, ["node", "--test", ...INGEST_DRAFT_PUBLISH_TEST_FILES]);
  assert.equal(result.coverage.materialIngest, true);
  assert.equal(result.coverage.draftPersistence, true);
  assert.equal(result.coverage.draftApproval, true);
  assert.equal(result.coverage.repositoryApproval, true);
  assert.equal(result.coverage.sourceBinding, true);
});

test("ingest draft publish smoke fails when focused tests fail", async () => {
  const { runIngestDraftPublishGate } = await import("../scripts/smoke-ingest-draft-publish-flow.mjs");

  const result = runIngestDraftPublishGate({ testFiles: ["tests/ingest-materials.test.js"] }, {
    runCommand() {
      return { status: 1 };
    }
  });

  assert.equal(result.ok, false);
  assert.equal(result.exitCode, 1);
  assert.equal(result.coverage.materialIngest, true);
});
