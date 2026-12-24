"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createMeetingJobRuntime } = require("../scripts/meeting-job-runtime.js");

test("meeting job runtime composes both recovery ports without the API connector", () => {
  const runtime = createMeetingJobRuntime({
    rootDir: "/fixtures/enterprise-wiki-meeting-runtime-test",
    postgresWikiStore: { query: async () => ({ rows: [] }) },
    crawlerService: {},
    openDeepResearchClient: {},
    documentExtractionService: { extractFile: async () => ({ ok: true, text: "" }) },
    appendAuditEvent: async () => {},
    signalWithTimeout: (signal) => ({ signal, clear() {} }),
    now: () => "2026-10-05T00:00:00.000Z",
    fetchImpl: async () => { throw new Error("network must not run during composition"); }
  });
  assert.equal(typeof runtime.resumeMeetingPrepJob, "function");
  assert.equal(typeof runtime.resumeMeetingSumJob, "function");
});
