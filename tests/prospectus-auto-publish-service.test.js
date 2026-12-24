"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createProspectusAutoPublishService } = require("../industry-prospectus/prospectus-auto-publish-service.js");

function createContext(overrides = {}) {
  return {
    prospectus: { id: "prospectus_1", companyName: "基流科技", status: "draft", data: {} },
    draft: { id: "draft_1", title: "基流科技招股书解读", companyIntro: "正文" },
    quality: { ok: true },
    reviewDisposition: { status: "warning", approvalBlocked: false },
    jobContext: { jobId: "job_1", reportProgress: () => {} },
    ...overrides
  };
}

function createFixture({ publishResult, publishError } = {}) {
  const records = [];
  const events = [];
  const service = createProspectusAutoPublishService({
    publishPort: {
      publishProspectusAnalysisDraft: async () => {
        if (publishError) throw new Error(publishError);
        return publishResult || { ok: true, status: "published", entryId: "entry_1" };
      }
    },
    prospectusStore: { upsertProspectus: async (record) => records.push(structuredClone(record)) },
    audit: { record: async (event, payload) => events.push({ event, payload }) },
    now: () => "2026-07-22T00:00:00.000Z"
  });
  return { service, records, events };
}

test("prospectus auto publish service marks an eligible analysis published", async () => {
  const fixture = createFixture();

  const result = await fixture.service.publishProspectusDraft(createContext());

  assert.equal(result.finalResult.ok, true);
  assert.equal(result.finalResult.status, "published");
  assert.equal(result.finalResult.entryId, "entry_1");
  assert.equal(fixture.records.at(-1).status, "published");
  assert.equal(fixture.events.at(-1).event, "industry.prospectus.auto_published");
  assert.equal(fixture.events.at(-1).payload.jobId, "job_1");
});

test("prospectus auto publish service preserves the draft when publication throws", async () => {
  const fixture = createFixture({ publishError: "approval unavailable" });

  const result = await fixture.service.publishProspectusDraft(createContext());

  assert.equal(result.finalResult.ok, false);
  assert.equal(result.finalResult.status, "draft");
  assert.equal(result.finalResult.outcome, "publish_failed");
  assert.equal(result.finalResult.autoPublishError, "approval unavailable");
  assert.equal(result.finalResult.retainedContent, true);
  assert.equal(result.finalResult.retryable, true);
  assert.equal(fixture.records.at(-1).data.autoPublish.status, "failed");
  assert.equal(fixture.events.at(-1).event, "industry.prospectus.auto_publish_failed");
});

test("prospectus auto publish service keeps a quality-blocked draft without calling publication", async () => {
  let calls = 0;
  const events = [];
  const service = createProspectusAutoPublishService({
    publishPort: { publishProspectusAnalysisDraft: async () => { calls += 1; return { ok: true }; } },
    prospectusStore: { upsertProspectus: async () => {} },
    audit: { record: async (event) => events.push(event) },
    now: () => "2026-07-22T00:00:00.000Z"
  });

  const result = await service.publishProspectusDraft(createContext({
    reviewDisposition: { status: "approval_blocked", approvalBlocked: true, reason: "事实冲突", blockingReasons: ["事实冲突"] }
  }));

  assert.equal(result.finalResult.status, "draft");
  assert.equal(result.finalResult.outcome, "draft_blocked");
  assert.equal(calls, 0);
  assert.deepEqual(events, [
    "industry.prospectus.auto_publish_blocked",
    "industry.prospectus.generation.blocked"
  ]);
});
