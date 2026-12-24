"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createRadarAutoIngestNotificationService
} = require("../radar-company/financing-auto-ingest-notification-service.js");

test("radar notification service does not load jobs while notifications are disabled", async () => {
  let reads = 0;
  const service = createRadarAutoIngestNotificationService({
    jobStore: {
      readIngestJobSummaries: async () => {
        reads += 1;
        return [];
      }
    },
    readReconciledState: async () => ({ financingRadar: {} }),
    writeRadarState: async () => {},
    audit: { record: async () => {} },
    normalizeCompletedIngestResult: (value) => value
  });

  const result = await service.notifyCompletedRadarJobs({ feishuNotifyEnabled: false });

  assert.deepEqual(result, { completed: 0, failed: 0 });
  assert.equal(reads, 0);
});


test("retained uncertain claims do not occupy the five-send batch or starve a fresh notification", async () => {
  const jobs = Array.from({ length: 6 }, (_, index) => ({ id: `job_${index}`, type: "ingest-materials", status: "completed",
    payload: { channel: "融资雷达", companyName: `公司${index}` },
    result: { ok: true, autoApproved: true, entryId: `entry_${index}` } }));
  let state = { financingRadar: { feishuNotifyClaims: jobs.slice(0, 5).map(job => ({ jobId: job.id, status: "uncertain" })) } };
  const hydrated = [];
  const service = createRadarAutoIngestNotificationService({
    jobStore: { readIngestJobSummaries: async options => {
      assert.equal(options.excludeRadarNotificationClaims, true);
      assert.equal(options.order, "oldest");
      return jobs;
    }, readIngestJob: async id => { hydrated.push(id); return jobs.find(job => job.id === id); } },
    readReconciledState: async () => state,
    writeRadarState: async radar => { state = { financingRadar: radar }; },
    audit: { record: async () => {} }, normalizeCompletedIngestResult: (result, jobId) => ({ ...result, jobId }),
    findEntryById: async id => ({ id, title: "公司5" }),
    fetchImpl: async url => url.includes("/pdf?") ? { ok: true, arrayBuffer: async () => Buffer.from("pdf") }
      : { ok: true, json: async () => ({ ok: true, sent: 1, total: 1 }) }
  });
  const result = await service.notifyCompletedRadarJobs({ feishuNotifyEnabled: true, serverBaseUrl: "https://wiki.example" });
  assert.deepEqual(hydrated, ["job_5"]);
  assert.equal(result.completed, 1);
  assert.equal(state.financingRadar.feishuNotifyClaims.filter(claim => claim.status === "uncertain").length, 5);
});

test("durable verified retry ignores stale legacy uncertainty and completes with the new claim identity", async () => {
  const job = { id: "job_retry", type: "ingest-materials", status: "completed",
    payload: { channel: "融资雷达", companyName: "重试公司" },
    result: { ok: true, autoApproved: true, entryId: "entry_retry" } };
  let completedInput;
  const state = { financingRadar: { feishuNotifyClaims: [{
    jobId: job.id, companyKey: "重试公司", status: "uncertain"
  }] } };
  const service = createRadarAutoIngestNotificationService({
    jobStore: {
      readIngestJobSummaries: async () => [job],
      readIngestJob: async () => job
    },
    readReconciledState: async () => state,
    writeRadarState: async () => {},
    audit: { record: async () => {} },
    normalizeCompletedIngestResult: (result, jobId) => ({ ...result, jobId }),
    findEntryById: async () => ({ id: "entry_retry", title: "重试公司" }),
    seedFinancingRadarNotificationClaims: async () => ({ ok: true }),
    claimFinancingRadarNotification: async () => ({
      ok: true, claimed: true, reason: "reclaimed", claim: { claimId: "new-claim" }
    }),
    completeFinancingRadarNotification: async input => { completedInput = input; return { ok: true }; },
    fetchImpl: async url => url.includes("/pdf?")
      ? { ok: true, arrayBuffer: async () => Buffer.from("pdf") }
      : { ok: true, json: async () => ({ ok: true, sent: 1, total: 1 }) }
  });
  const result = await service.notifyCompletedRadarJobs({ feishuNotifyEnabled: true, serverBaseUrl: "https://wiki.example" });
  assert.equal(result.completed, 1);
  assert.equal(completedInput.claimId, "new-claim");
  assert.equal(completedInput.deliveryStatus, "notified");
});
