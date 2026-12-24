"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { createRadarAutoIngestReconciler } = require("../radar-company/financing-auto-ingest-reconciler.js");
const { Result } = require("../shared/result.js");

test("durable notification claim blocks resend without rewriting legacy radar state on completion or replay", async () => {
  const durableClaims = new Map();
  let legacyWrites = 0;
  const fetchCalls = [];
  const audits = [];
  const job = completedRadarJob();
  let state = {
    financingRadar: { candidates: [], runs: [] },
    entries: [{ id: "entry_company", type: "公司", title: "示例科技" }]
  };
  const reconciler = createRadarAutoIngestReconciler({
    jobStore: {
      readIngestJobSummaries: async () => [job],
      readIngestJob: async () => job
    },
    readReconciledState: async () => state,
    writeRadarState: async (financingRadar) => {
      legacyWrites += 1;
      state = { ...state, financingRadar };
      return { ok: true };
    },
    markCandidateAutoIngest: async () => {},
    failureService: {},
    audit: { record: async (type, detail) => audits.push({ type, detail }) },
    findEntryById: async () => state.entries[0],
    internalApiHeaders: (headers = {}) => headers,
    fetchImpl: async (url) => {
      fetchCalls.push(url);
      if (url.includes("/api/entries/pdf")) return response({ arrayBuffer: Buffer.from("pdf") });
      if (url.includes("/api/feishu-switch-context")) return response({ json: { ok: true, total: 1, switched: 1 } });
      return response({ json: { ok: true, total: 1, sent: 1 } });
    },
    seedFinancingRadarNotificationClaims: async () => Result.ok({ seeded: 0 }),
    claimFinancingRadarNotification: async ({ jobId, companyKey }) => {
      const existing = durableClaims.get(jobId) || Array.from(durableClaims.values())
        .find((claim) => claim.companyKey === companyKey);
      if (existing) {
        return Result.ok({
          claimed: false,
          alreadyNotified: existing.status === "notified",
          reason: existing.status === "notified" ? "already-notified" : "in-progress",
          claim: existing
        });
      }
      const claim = { jobId, companyKey, status: "notifying", claimId: "claim-1", notifyResult: {} };
      durableClaims.set(jobId, claim);
      return Result.ok({ claimed: true, alreadyNotified: false, reason: "claimed", claim });
    },
    completeFinancingRadarNotification: async ({ jobId, claimId, notifyResult }) => {
      const claim = durableClaims.get(jobId);
      assert.equal(claimId, claim.claimId);
      claim.status = "notified";
      claim.notifyResult = notifyResult;
      return Result.ok({ claim });
    }
  });
  const config = { feishuNotifyEnabled: true, serverBaseUrl: "http://wiki.test" };

  const first = await reconciler.notifyCompletedRadarJobs(config);
  assert.equal(first.completed, 1);
  assert.equal(fetchCalls.length, 4);

  state = {
    ...state,
    financingRadar: { candidates: [], runs: [] }
  };
  const second = await reconciler.notifyCompletedRadarJobs(config);

  assert.equal(second.completed, 1);
  assert.equal(fetchCalls.length, 4);
  assert.equal(durableClaims.get(job.id).status, "notified");
  assert.equal(legacyWrites, 0);
  assert.equal(state.financingRadar.feishuNotifiedJobIds, undefined);
  assert.equal(audits.filter((event) => event.type === "financing.radar.feishu.notify").length, 2);
  assert.equal(audits.at(-1).detail.skipped, 1);
});

test("financing auto-ingest runner injects postgres durable notification operations", () => {
  const source = fs.readFileSync(
    path.join(__dirname, "..", "radar-company/financing-auto-ingest-runner.js"),
    "utf8"
  );

  assert.match(source, /durableNotificationStore\s*=\s*deps\.postgresWikiStore\?\.isEnabled\?\.\(\)/);
  assert.match(source, /claimFinancingRadarNotification:\s*durableNotificationStore\?\.claimFinancingRadarNotification/);
  assert.match(source, /completeFinancingRadarNotification:\s*durableNotificationStore\?\.completeFinancingRadarNotification/);
  assert.match(source, /seedFinancingRadarNotificationClaims:\s*durableNotificationStore\?\.seedFinancingRadarNotificationClaims/);
});

function completedRadarJob() {
  return {
    id: "job_financing_radar_test",
    type: "ingest-materials",
    status: "completed",
    payload: {
      uploader: "融资雷达后台",
      companyName: "示例科技"
    },
    result: {
      ok: true,
      autoApproved: true,
      entryId: "entry_company",
      entryTitle: "示例科技",
      companyName: "示例科技"
    },
    completedAt: "2026-07-18T00:00:00.000Z"
  };
}

function response({ json = {}, arrayBuffer = null } = {}) {
  return {
    ok: true,
    json: async () => json,
    arrayBuffer: async () => arrayBuffer || Buffer.alloc(0)
  };
}
