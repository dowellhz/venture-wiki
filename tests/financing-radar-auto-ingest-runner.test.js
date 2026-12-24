/* eslint no-unused-vars: 0 -- split scenario files intentionally share a stable fixture preamble */
const test = require("node:test");

const assert = require("node:assert/strict");

const { Result } = require("../shared/result.js");

const { createRadarAutoIngestTrigger } = require("../radar-company/financing-auto-ingest-trigger.js");

const { createFinancingAutoIngestRunner } = require("../radar-company/financing-auto-ingest-runner.js");
const { createCnFinancingRadarSearchPortFromRuntime } = require("../crawler/cn-financing-radar-search-port.js");

test("radar auto ingest runner archives expired drafts before recovery work", async () => {
  let state = { entries: [], financingRadar: { candidates: [] }, jobs: [] };
  const writes = [];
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
    postgresWikiStore: {
      readFinancingRadarDrafts: async () => [{
        id: "draft_old",
        title: "旧融资公司",
        type: "公司",
        qualityProfile: "financing_radar",
        draftRevision: "revision-1",
        createdAt: "2026-07-01T00:00:00.000Z"
      }],
      archiveDraftRecord: async (command) => {
        writes.push(command);
        return { ok: true };
      }
    },
    now: () => "2026-08-14T00:00:00.000Z"
  });

  await runner.autoIngestFinancingCandidates({
    lookbackDays: 365,
    draftPublicationMaxAgeDays: 7,
    autoIngestMaxActiveJobs: 1
  });

  assert.equal(writes.length, 1);
  assert.equal(writes[0].draftId, "draft_old");
  assert.equal(writes[0].expectedDraftRevision, "revision-1");
  assert.equal(writes[0].archiveReason, "financing-publication-window-expired");
});

test("radar auto ingest runner archives unrepaired headline-name candidates before enqueue", async () => {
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
        sourceText: "近日，该公司完成新一轮超3亿元融资。"
      }]
    },
    jobs: []
  };
  const audits = [];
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
      appendAuditEvent: async (event) => audits.push(event)
    },
    fetch: async () => assert.fail("unrepaired headline-name candidate must not call ingest API")
  });

  await runner.autoIngestFinancingCandidates({
    lookbackDays: 30,
    autoIngestMaxActiveJobs: 1,
    autoIngestMaxAttempts: 3,
    autoUpdateExisting: false
  });

  const [candidate] = state.financingRadar.candidates;
  assert.equal(candidate.status, "已归档");
  assert.equal(candidate.autoIngestStatus, "failed");
  assert.equal(candidate.archiveReason, "invalid-financing-candidate-company-name");
  assert.match(candidate.autoIngestError, /融资新闻标题/);
  assert.equal(audits.includes("financing.radar.auto_ingest.invalid_candidate_name"), true);
});

test("radar auto ingest runner hydrates source evidence before enqueue", async () => {
  let state = {
    entries: [],
    financingRadar: {
      candidates: [{
        companyName: "测试公司",
        sourceUrl: "https://rss.example/item",
        financingDate: new Date().toISOString(),
        round: "A轮",
        amount: "数千万元",
        investors: "测试资本",
        summary: "测试公司完成A轮数千万元融资。",
        sourceText: "未获得可直接引用的网页正文，仅作为待核验线索。"
      }]
    },
    jobs: []
  };
  const searchCalls = [];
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
    searchPort: createCnFinancingRadarSearchPortFromRuntime({ getCrawlerRuntime: async () => ({ crawlerService: {
      fetchCompanyInfoByQueries: async (companyName, queries) => {
          searchCalls.push({ companyName, queries });
          return {
            pages: [{
              title: "测试公司完成A轮融资",
              url: "https://news.example/test-company-a-round",
              query: queries[0].query,
              rawText: "测试公司是一家面向企业客户提供知识管理平台的公司。近日，测试公司完成A轮数千万元融资，本轮由测试资本领投。"
            }]
          };
      }
    } }) }),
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
    autoIngestSourceHydrationMaxPerRun: 1,
    autoUpdateExisting: false,
    serverBaseUrl: "http://127.0.0.1:1234"
  });

  const [candidate] = state.financingRadar.candidates;
  assert.equal(searchCalls.length, 1);
  assert.equal(candidate.sourceEvidenceHydrationStatus, "succeeded");
  assert.equal(candidate.sourceUrl, "https://news.example/test-company-a-round");
  assert.equal(candidate.originalSourceUrl, "https://rss.example/item");
  assert.equal(enqueued.length, 1);
  assert.equal(enqueued[0].materials[0].publicPages[0].url, "https://news.example/test-company-a-round");
});

test("radar auto ingest runner leaves candidate pending when source hydration is still not ready", async () => {
  let state = {
    entries: [],
    financingRadar: {
      candidates: [{
        companyName: "测试公司",
        sourceUrl: "https://rss.example/item",
        financingDate: new Date().toISOString(),
        round: "A轮",
        amount: "数千万元",
        investors: "测试资本",
        summary: "测试公司完成A轮数千万元融资。",
        sourceText: "未获得可直接引用的网页正文，仅作为待核验线索。"
      }]
    },
    jobs: []
  };
  const searchCalls = [];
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
      searchCompany: async (companyName, queries) => {
          searchCalls.push({ companyName, queries });
          return {
            pages: [{
              title: "测试公司完成融资",
              url: "https://news.example/test-company",
              query: queries[0].query,
              rawText: "测试公司近日完成A轮数千万元融资，本轮由测试资本领投。"
            }]
          };
      }
    },
    fetch: async () => assert.fail("source hydration failure must not call ingest API")
  });

  await runner.autoIngestFinancingCandidates({
    lookbackDays: 30,
    autoIngestMaxActiveJobs: 1,
    autoIngestMaxAttempts: 3,
    autoIngestSourceHydrationMaxPerRun: 1,
    autoIngestSourceHydrationRetryDelayMs: 60 * 60 * 1000,
    autoUpdateExisting: false,
    serverBaseUrl: "http://127.0.0.1:1234"
  });

  const [candidate] = state.financingRadar.candidates;
  assert.equal(searchCalls.length, 1);
  assert.equal(candidate.sourceEvidenceHydrationStatus, "failed");
  assert.equal(candidate.sourceEvidenceHydrationAttempts, 1);
  assert.match(candidate.sourceEvidenceHydrationError, /补充检索未返回/);
  assert.ok(candidate.sourceEvidenceHydrationNextRetryAt);
  assert.equal(candidate.autoIngestStatus || "", "");
  assert.equal(candidate.workflow.stage, "evidence_pending");
  assert.equal(candidate.workflow.nextAction, "hydrate_evidence");
});

test("radar auto ingest payload includes candidate source url public page", async () => {
  let payload;
  const trigger = createRadarAutoIngestTrigger({
    fetch: async (_url, options) => {
      payload = JSON.parse(options.body);
      return { ok: true, json: async () => ({ ok: true }) };
    },
    internalApiHeaders: (headers) => headers
  });

  await trigger.triggerIngestPipeline({
    companyName: "测试公司",
    sourceUrl: "https://www.itjuzi.com/investevent/14699908",
    financingDate: "2026-07-05",
    round: "A轮",
    amount: "数千万元",
    sourceTitle: "测试公司获得数千万元A轮融资",
    sourceText: "测试公司是一家面向企业客户提供知识管理平台的公司。近日，测试公司完成A轮数千万元融资。"
  }, { serverBaseUrl: "http://127.0.0.1:1234" }, "job_test");

  assert.equal(payload.materials[0].publicPages[0].url, "https://www.itjuzi.com/investevent/14699908");
  assert.equal(payload.materials[0].sourceRole, "discovery-seed");
  assert.match(payload.materials[0].publicPages[0].rawText, /公司名称：测试公司/);
  assert.equal(payload.materials[0].companyIngestCandidate.kind, "CompanyIngestCandidate");
  assert.deepEqual(payload.materials[0].companyIngestCandidate.financing, {
    date: "2026-07-05",
    round: "A轮",
    amount: "数千万元",
    investors: ""
  });
  assert.equal(payload.bypassQualityGate, false);
  assert.equal(payload.autoApprove, false);
});

test("radar auto ingest only enables direct approval for grounded domestic candidates", async () => {
  let payload;
  const trigger = createRadarAutoIngestTrigger({
    fetch: async (_url, options) => {
      payload = JSON.parse(options.body);
      return { ok: true, json: async () => ({ ok: true }) };
    },
    internalApiHeaders: (headers) => headers
  });

  await trigger.triggerIngestPipeline({
    companyName: "测试公司",
    sourceUrl: "https://example.com/funding",
    sourceTitle: "测试公司完成A轮融资",
    sourceText: "测试公司是一家企业软件公司，位于中国杭州，近日完成A轮融资。",
    financingDate: "2026-08-17",
    round: "A轮",
    amount: "数千万元",
    semanticNormalization: { status: "confirmed" },
    entityRouting: {
      status: "grounded",
      targetLibrary: "domestic",
      countryOrRegion: "中国",
      evidenceQuote: "测试公司位于中国杭州",
      confidence: 0.96
    }
  }, { serverBaseUrl: "http://127.0.0.1:1234", aiEntityRoutingMinConfidence: 0.85 }, "job_domestic");

  assert.equal(payload.autoApprove, true);
});

test("radar auto ingest trigger approves a retained financing draft through the internal API", async () => {
  let request;
  const trigger = createRadarAutoIngestTrigger({
    fetch: async (url, options) => {
      request = { url, options };
      return { ok: true, json: async () => ({ ok: true, entryId: "entry_1" }) };
    },
    internalApiHeaders: (headers) => ({ ...headers, "X-Internal-Worker-Token": "token" })
  });

  const result = await trigger.approveRetainedDraft("draft_1", { serverBaseUrl: "http://127.0.0.1:1234/" });

  assert.equal(result.entryId, "entry_1");
  assert.equal(request.url, "http://127.0.0.1:1234/api/drafts/approve");
  assert.equal(request.options.headers["X-Internal-Worker-Token"], "token");
  assert.deepEqual(JSON.parse(request.options.body), {
    draftId: "draft_1",
    reviewer: "融资雷达历史草稿恢复",
    autoApproved: true,
    bypassQualityGate: false,
    qualityProfile: "financing_radar"
  });
});
