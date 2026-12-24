/* eslint no-unused-vars: 0 -- split scenario files intentionally share a stable fixture preamble */
const test = require("node:test");

const assert = require("node:assert/strict");

const { Result } = require("../shared/result.js");

const { createRadarAutoIngestTrigger } = require("../radar-company/financing-auto-ingest-trigger.js");

const { createFinancingAutoIngestRunner } = require("../radar-company/financing-auto-ingest-runner.js");

test("radar auto ingest runner repairs headline-name candidates before enqueue", async () => {
  let state = {
    entries: [],
    financingRadar: {
      candidates: [{
        companyName: "星凡智能完成新一轮超3亿",
        sourceUrl: "https://www.itjuzi.com/investevent/14699744",
        financingDate: new Date().toISOString(),
        round: "新一轮融资",
        amount: "超3亿元",
        investors: "测试资本",
        sourceTitle: "星凡智能完成新一轮超3亿融资",
        sourceText: "星凡科技是一家机器人智能公司，面向工业场景提供智能机器人系统和自动化解决方案。近日，星凡科技完成新一轮超3亿元融资。",
        autoIngestReviewRecovery: {
          status: "retry-scheduled",
          fingerprint: "old-draft"
        },
        autoIngestNextRetryAt: "2099-01-01T00:00:00.000Z"
      }]
    },
    jobs: []
  };
  const audits = [];
  const enqueued = [];
  const leaseEvents = [];
  const runner = createFinancingAutoIngestRunner({
    autoIngestLease: {
      acquire: async (reason) => {
        leaseEvents.push(`acquire:${reason}`);
        return async () => leaseEvents.push("release");
      }
    },
    readReconciledState: async () => state,
    writeRadarState: async (radar) => {
      state = { ...state, financingRadar: radar };
    },
    stateStore: {
      readState: async () => state,
      writeState: async (next) => {
        state = next;
      },
      appendAuditEvent: async (event) => audits.push(event)
    },
    fetch: async (url, options = {}) => {
      if (String(url).endsWith("/api/health")) {
        return { ok: true, json: async () => ({ ok: true }) };
      }
      enqueued.push(JSON.parse(options.body));
      return {
        ok: true,
        json: async () => ({ ok: true, deferred: true, reason: "queued for test" })
      };
    }
  });

  await runner.autoIngestFinancingCandidates({
    lookbackDays: 30,
    autoIngestMaxActiveJobs: 1,
    autoIngestMaxAttempts: 3,
    autoUpdateExisting: false,
    serverBaseUrl: "http://127.0.0.1:1234"
  });

  const [candidate] = state.financingRadar.candidates;
  assert.equal(candidate.companyName, "星凡科技");
  assert.equal(candidate.rawCompanyName, "星凡智能完成新一轮超3亿");
  assert.equal(candidate.radarCompanyNameNormalized, true);
  assert.equal(candidate.archiveReason || "", "");
  assert.equal(candidate.autoIngestReviewRecovery, null);
  assert.equal(candidate.autoIngestNextRetryAt, "");
  assert.equal(enqueued[0].companyName, "星凡科技");
  assert.deepEqual(leaseEvents, ["acquire:auto-ingest", "release"]);
});

test("radar auto ingest runner verifies a suspicious name before search and enqueue", async () => {
  let state = {
    entries: [],
    financingRadar: {
      candidates: [{
        id: "candidate_gravie",
        companyName: "Gravie2",
        sourceUrl: "https://www.itjuzi.com/investevent/14701741",
        financingDate: new Date().toISOString(),
        round: "F轮",
        amount: "1亿美元",
        investors: "General Atlantic",
        sourceTitle: "Gravie获得F轮融资",
        sourceText: "Gravie2是一家健康保险服务商，面向中小企业提供健康福利平台。近日，Gravie完成F轮融资，由General Atlantic领投。"
      }]
    },
    jobs: []
  };
  const enqueued = [];
  const runner = createFinancingAutoIngestRunner({
    readReconciledState: async () => state,
    writeRadarState: async (radar) => {
      state = { ...state, financingRadar: radar };
    },
    stateStore: {
      readState: async () => state,
      writeState: async (next) => {
        state = next;
      },
      appendAuditEvent: async () => {}
    },
    searchPort: {
      searchCompany: async () => ({
          pages: [
            { url: "https://example.com/one", rawText: "Gravie（Gravie2）是一家健康福利公司。" },
            { url: "https://example.org/two", rawText: "Gravie2（Gravie）完成融资。" }
          ]
      })
    },
    correctFinancingCandidateName: async () => Result.ok({
      decision: "correct",
      canonicalName: "Gravie",
      confidence: 0.99,
      reason: "标题和正文均支持 Gravie",
      evidence: [{ field: "sourceTitle", quote: "Gravie获得F轮融资" }]
    }),
    fetch: async (url, options = {}) => {
      if (String(url).endsWith("/api/health")) return { ok: true, json: async () => ({ ok: true }) };
      enqueued.push(JSON.parse(options.body));
      return { ok: true, json: async () => ({ ok: true, deferred: true }) };
    }
  });

  await runner.autoIngestFinancingCandidates({
    lookbackDays: 30,
    autoIngestMaxActiveJobs: 1,
    autoIngestMaxAttempts: 3,
    autoUpdateExisting: false,
    serverBaseUrl: "http://127.0.0.1:1234"
  });

  assert.equal(state.financingRadar.candidates[0].companyName, "Gravie");
  assert.equal(enqueued.length, 1, JSON.stringify(state.financingRadar.candidates[0]));
  assert.equal(enqueued[0].companyName, "Gravie");
  assert.match(enqueued[0].materials[0].text, /公司名称：Gravie/);
});

test("radar auto ingest runner skips before supplementation when another process owns the lease", async () => {
  const audits = [];
  let stateReads = 0;
  const runner = createFinancingAutoIngestRunner({
    autoIngestLease: { acquire: async () => null },
    readReconciledState: async () => {
      stateReads += 1;
      return { entries: [], financingRadar: { candidates: [] } };
    },
    writeRadarState: async () => {},
    stateStore: {
      appendAuditEvent: async (event, detail) => audits.push({ event, detail })
    }
  });

  const result = await runner.autoIngestFinancingCandidates({
    autoIngestMaxActiveJobs: 1
  });

  assert.deepEqual(result, { skipped: true, reason: "shared-lease-active" });
  assert.equal(stateReads, 0);
  assert.equal(audits[0].event, "financing.radar.auto_ingest.lease_skipped");
});

test("radar auto ingest runner releases the shared lease after an unexpected failure", async () => {
  let released = 0;
  const runner = createFinancingAutoIngestRunner({
    autoIngestLease: {
      acquire: async () => async () => {
        released += 1;
      }
    },
    readReconciledState: async () => {
      throw new Error("state unavailable");
    },
    writeRadarState: async () => {},
    stateStore: {
      readState: async () => ({ jobs: [] }),
      appendAuditEvent: async () => {}
    }
  });

  await assert.rejects(
    runner.autoIngestFinancingCandidates({ autoIngestMaxActiveJobs: 1 }),
    /state unavailable/
  );
  assert.equal(released, 1);
});

test("radar auto ingest runner starts another company when an old running job lost heartbeat", async () => {
  let state = {
    entries: [],
    financingRadar: {
      candidates: [{
        companyName: "远景数科",
        sourceUrl: "https://example.com/next-company-round",
        financingDate: new Date().toISOString(),
        round: "A轮",
        amount: "1亿元",
        investors: "测试资本",
        sourceTitle: "远景数科完成A轮融资",
        sourceText: "远景数科是一家面向企业客户提供数据分析平台和经营决策软件的公司，帮助客户管理业务数据。近日，远景数科完成A轮1亿元融资，由测试资本领投。"
      }]
    },
    jobs: [{
      id: "job_financing_radar_stale",
      type: "ingest-materials",
      status: "running",
      heartbeatAt: "2020-01-01T00:00:00.000Z",
      leaseExpiresAt: "2099-01-01T00:00:00.000Z",
      payload: { companyName: "暂停公司", channel: "融资雷达" }
    }]
  };
  const enqueued = [];
  const runner = createFinancingAutoIngestRunner({
    readReconciledState: async () => state,
    writeRadarState: async (radar) => {
      state = { ...state, financingRadar: radar };
    },
    stateStore: {
      readState: async () => state,
      writeState: async (next) => { state = next; },
      appendAuditEvent: async () => {}
    },
    fetch: async (url, options = {}) => {
      if (String(url).endsWith("/api/health")) return { ok: true, json: async () => ({ ok: true }) };
      enqueued.push(JSON.parse(options.body));
      return { ok: true, json: async () => ({ ok: true, deferred: true }) };
    }
  });

  await runner.autoIngestFinancingCandidates({
    lookbackDays: 30,
    autoIngestMaxActiveJobs: 1,
    autoIngestMaxAttempts: 3,
    autoUpdateExisting: false,
    serverBaseUrl: "http://127.0.0.1:1234"
  });

  assert.equal(enqueued.length, 1, JSON.stringify(state.financingRadar.candidates[0]));
  assert.equal(enqueued[0].companyName, "远景数科");
});

test("radar auto ingest trigger auto-fixes a retained financing draft before approval", async () => {
  let request;
  const trigger = createRadarAutoIngestTrigger({
    fetch: async (url, options) => {
      request = { url, options };
      return { ok: true, json: async () => ({ ok: true, changed: true }) };
    },
    internalApiHeaders: (headers) => headers
  });

  const result = await trigger.autoFixRetainedDraft("draft_1", {
    serverBaseUrl: "http://127.0.0.1:1234/"
  });

  assert.equal(result.changed, true);
  assert.equal(request.url, "http://127.0.0.1:1234/api/drafts/auto-fix");
  assert.deepEqual(JSON.parse(request.options.body), {
    draftId: "draft_1",
    actor: "融资雷达历史草稿恢复",
    qualityProfile: "financing_radar"
  });
});
