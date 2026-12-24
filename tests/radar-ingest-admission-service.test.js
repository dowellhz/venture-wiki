const assert = require("node:assert/strict");
const test = require("node:test");

const { createRadarIngestAdmissionService } = require("../radar-company/radar-ingest-admission-service.js");

test("radar ingest admission reads active postgres summaries instead of full jobs", async () => {
  const calls = [];
  const service = createRadarIngestAdmissionService({
    postgresWikiStore: {
      isEnabled: () => true,
      readIngestJobSummaries: async (options) => {
        calls.push(["readIngestJobSummaries", options]);
        return [{
          id: "job_financing_radar_active",
          type: "ingest-materials",
          status: "running",
          payload: { channel: "融资雷达" }
        }];
      },
      readJobs: async () => {
        throw new Error("full readJobs should not be used for radar admission");
      }
    },
    readRadarIngestJobs: async () => {
      throw new Error("full state fallback should not be used when postgres summaries are available");
    },
    appendAuditEvent: async () => {}
  });

  const result = await service.checkAdmission({
    jobId: "job_financing_radar_next",
    companyName: "测试公司",
    channel: "融资雷达"
  });

  assert.equal(result.deferred, true);
  assert.deepEqual(calls, [[
    "readIngestJobSummaries",
    { radarOnly: true, statuses: ["queued", "running"], limit: 100 }
  ]]);
});

test("radar ingest admission lets another company proceed when the running job lost heartbeat", async () => {
  const service = createRadarIngestAdmissionService({
    postgresWikiStore: {
      isEnabled: () => true,
      readIngestJobSummaries: async () => [{
        id: "job_financing_radar_stale",
        type: "ingest-materials",
        status: "running",
        heartbeatAt: "2020-01-01T00:00:00.000Z",
        leaseExpiresAt: "2099-01-01T00:00:00.000Z",
        payload: { companyName: "暂停公司", channel: "融资雷达" }
      }]
    },
    appendAuditEvent: async () => {}
  });

  const result = await service.checkAdmission({
    jobId: "job_financing_radar_next",
    companyName: "下一家公司",
    channel: "融资雷达"
  });

  assert.deepEqual(result, { ok: true });
});

test("radar ingest admission consumes only the injected local job projection", async () => {
  let localReads = 0;
  const service = createRadarIngestAdmissionService({
    readRadarIngestJobs: async () => {
      localReads += 1;
      return [{
        id: "job_financing_radar_local",
        type: "ingest-materials",
        status: "queued",
        payload: { channel: "融资雷达" }
      }];
    }
  });

  const result = await service.checkAdmission({
    jobId: "job_financing_radar_next",
    channel: "融资雷达"
  });

  assert.equal(localReads, 1);
  assert.equal(result.deferred, true);
});

test("radar ingest admission never falls back to local jobs when Postgres is authoritative", async () => {
  let localReads = 0;
  const service = createRadarIngestAdmissionService({
    postgresWikiStore: { isEnabled: () => true },
    readRadarIngestJobs: async () => {
      localReads += 1;
      return [];
    }
  });

  await assert.rejects(() => service.checkAdmission({
    jobId: "job_financing_radar_next",
    channel: "融资雷达"
  }), (error) => error.code === "RADAR_ADMISSION_STORE_UNAVAILABLE" && error.retryable === true);
  assert.equal(localReads, 0);
});
