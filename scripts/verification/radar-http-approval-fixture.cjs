"use strict";
const assert = require("node:assert/strict");
const { resolveFinancingIngestTaskIdentity } = require("../../radar-company/financing-ingest-task-identity.js");
const { createAuthService } = require("../../auth/auth-service.js");
const { createApiRouter } = require("../../routes/api-router.js");
const { json, readBodyJson } = require("../../shared/http-utils.js");
const { createEntryWorkflowService } = require("../../entry/entry-workflow-service.js");
const { createPostgresDraftStore, upsertDraftWithClient } = require("../../storage/postgres/postgres-draft-record-access.js");
const { createPostgresSourceStore, upsertSourceWithClient } = require("../../storage/postgres/postgres-source-record-access.js");
const { createPostgresEntryReadStore } = require("../../storage/postgres/postgres-entry-read-access.js");
const { createPostgresEntryCommitStore } = require("../../storage/postgres/postgres-entry-commit-store.js");
const { upsertEntryWithClient } = require("../../storage/postgres/postgres-entry-write-store.js");
const { writeAppStateValueWithClient, upsertPipelineItemWithClient } = require("../../storage/postgres/postgres-wiki-utils.js");
const { createPostgresFinancingRadarWorkRepository } = require("../../storage/postgres/radar/postgres-financing-radar-work-repository.js");
const { createPostgresRadarModelBudgetStore } = require("../../storage/postgres/radar/postgres-radar-model-budget-store.js");
const { createServerRadarModelBudgetRuntime } = require("../../server/server-radar-model-budget-runtime.js");
const { prepareFinancingPublicationLinks } = require("../../radar-company/financing-publication-link.js");
const { createFundingParticipantReviewAiService } = require("../../shared-company/funding/funding-participant-review-ai-service.js");
const { createWikiTextNormalizer } = require("../../text/wiki-text-normalizer.js");
const { templates, INTAKE_RULES } = require("../../shared/shared-config.js");
const { cleanPublicPageText, isWebsiteBoilerplateLine, stripExternalCitationNumbers } = require("../../text/text-cleaning.js");
const { syncCompanyIntroSection } = require("../../shared/analysis-postprocessor.js");

async function createHttpApprovalFixture({ query, withClient, options }) {
  const draftId = "http-approval-draft", candidateKey = "http-approval-candidate", taskId = resolveFinancingIngestTaskIdentity({ id: candidateKey }).taskId;
  const title = "HTTP复审公司", url = "https://fixture.invalid/financing", at = "2026-09-29T00:00:00.000Z";
  const quote = `${title}于2026年9月29日完成A轮融资，金额为1000万元，未披露投资方。`;
  const intro = `${title}成立于2024年，总部位于上海，为企业提供知识管理、资料检索和研究工具。核心产品包括企业知识库、资料入库系统和行业研究工作台。产品服务企业内部研究、投融资和战略分析场景，采用软件订阅服务模式。${quote}`;
  const draft = { id: draftId, title, type: "公司", status: "待审核", qualityProfile: "financing_radar", summary: `${title}是一家企业服务公司，面向企业客户提供知识管理软件。`,
    companyIntro: intro, companyIntroData: { oneLine: { content: `${title}是一家企业服务公司，面向企业客户提供知识管理软件。` },
      basicInfo: { 公司名称: title, 成立时间: "2024年", 总部地址: "上海" }, products: { content: "企业知识库、资料入库系统和研究工作台。" } },
    sections: { 核心业务: "企业知识管理软件", 商业模式: "软件订阅", 本轮融资: quote }, sourceIds: ["http-approval-source"], createdAt: at,
    fieldEvidence: [{ fieldKey: "本轮融资", fieldLabel: "本轮融资", status: "verified", sources: [{ sourceId: "http-approval-source", url, quote }] }],
    fundingEvents: [{ id: "http-approval-funding", date: "2026-09-29", round: "A轮", amount: "1000万元", investors: [],
      sourceRefs: [{ url, title: "官方融资材料", quote, sourceType: "official" }] }] };
  const source = { id: draft.sourceIds[0], title: "官方融资材料", type: "网页", parsedText: intro, usedBy: [],
    publicPages: [{ url, title: "官方融资材料", rawText: intro, text: intro }] };
  await query("INSERT INTO wiki_drafts(id,data) VALUES ($1,$2::jsonb)", [draftId, JSON.stringify(draft)]);
  await query("INSERT INTO wiki_sources_core(id,data) VALUES ($1,$2::jsonb)", [source.id, JSON.stringify(source)]);
  await query(`INSERT INTO wiki_financing_radar_candidates(candidate_key,data,workflow_outcome)
    VALUES ($1,$2::jsonb,'failed')`, [candidateKey, JSON.stringify({ id: candidateKey, companyName: title,
      autoIngestDraftId: draftId, autoIngestTaskId: taskId, autoIngestAttempts: 2, autoIngestStatus: "failed" })]);
  const ledgerKey = `radar-model-budget-v1:${taskId}`;
  await query(`INSERT INTO wiki_pipeline_stage_checkpoints(task_id,namespace,owner_type,owner_id,status,design_version,revision,data)
    VALUES ($1,'radar-model-budget-v1','radar_candidate',$2,'running','1',1,$3::jsonb)`, [ledgerKey, candidateKey,
    JSON.stringify({ version: 1, taskId, startedAt: Date.now(), limits: { maxCalls: 1, maxTokens: 200000, maxDurationMs: 600000 },
      calls: [], requestOutputTokenLimit: 1024 })]);
  const sources = createPostgresSourceStore({ query, withClient, ...options });
  const drafts = createPostgresDraftStore({ query, withClient, ...options, readSourcesByIds: sources.readSourcesByIds });
  const entries = createPostgresEntryReadStore({ query });
  const work = createPostgresFinancingRadarWorkRepository({ withClient, candidateKey: value => value.storageKey || value.id, dateOrNull: options.dateOrNull });
  let fault = "before-commit", modelCalls = 0, committed = 0, entryWrites = 0;
  let approvalController;
  let reviewSaved = false;
  const commits = createPostgresEntryCommitStore({ withClient, ...options,
    prepareRadarPublicationLinks: prepareFinancingPublicationLinks, prepareEntryForStorage: async entry => ({ entry }),
    upsertSourceWithClient, upsertDraftWithClient, upsertPipelineItemWithClient,
    upsertEntryWithClient: async (client, entry) => {
      await upsertEntryWithClient(client, entry, options);
      entryWrites++;
      if (fault === "expire-after-write") await client.query("SELECT pg_sleep(0.4)");
    }
  });
  const budgetClient = fn => withClient(async client => {
    if (fault === "refresh-after-review" && reviewSaved) await client.query("SELECT 1 / 0");
    return fn(client);
  });
  const store = { isEnabled: () => true, ...sources, ...drafts, ...entries,
    ...createPostgresRadarModelBudgetStore({ withClient: budgetClient }),
    claimFinancingRadarCandidateWork: work.claimCandidateWork,
    checkpointFinancingRadarCandidateWork: async (...args) => {
      const saved = await work.checkpointCandidateWork(...args);
      if (saved && args[1]?.reviewStages) reviewSaved = true;
      return saved;
    },
    releaseFinancingRadarCandidateWork: work.releaseCandidateWork, readRadarDraftApprovalBinding: work.readDraftApprovalBinding,
    commitApprovedDraftState: async payload => {
      assert.equal(payload.candidateExecution.taskId, taskId);
      assert.notEqual(payload.candidateExecution.leaseId, "forged");
      if (fault === "before-commit") return { ok: false, error: "injected approval commit failure" };
      if (fault === "expire-after-write") await query("UPDATE wiki_financing_radar_candidates SET lease_expires_at=clock_timestamp()+interval '200 milliseconds' WHERE candidate_key=$1", [candidateKey]);
      const result = await commits.commitApprovedDraftState(payload);
      if (result.ok) committed++;
      return result;
    }
  };
  const readLedger = async () => (await query("SELECT data FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1", [ledgerKey])).rows[0].data;
  const review = createFundingParticipantReviewAiService({ getModelConfig: () => ({ baseUrl: "https://model.invalid", model: "fixture", apiKey: "fixture" }),
    appendAuditEvent: async () => {}, readRuntimeEnv: () => "", fetchImpl: async (_url, request) => {
      modelCalls++;
      const ledger = await readLedger();
      assert.equal(ledger.calls.length, 1);
      assert.equal(ledger.calls[0].status, "reserved");
      const input = JSON.parse(JSON.parse(request.body).messages[1].content);
      return { ok: true, json: async () => ({ usage: { total_tokens: 100 }, choices: [{ message: { content: JSON.stringify({
        reviews: input.events.map(event => ({ eventId: event.eventId, decision: "accept", date: "2026-09-29", dateEvidenceQuote: quote,
          round: "A轮", amount: "1000万元", sourceUrl: url, eventEvidenceQuote: quote, participants: [], reason: "来源确认融资事件" }))
      }) } }] }) };
    }
  });
  const normalizer = createWikiTextNormalizer({ templates, intakeRules: INTAKE_RULES, companySummarySectionMaxLength: 300,
    cleanPublicPageText, isWebsiteBoilerplateLine, stripExternalCitationNumbers });
  const mustNotRun = () => assert.fail("approval must not use full-state fallback or external enrichment");
  const createWorkflow = () => createEntryWorkflowService({ postgresWikiStore: store, readState: mustNotRun, writeState: mustNotRun,
    appendAuditEvent: async () => {}, readClientState: mustNotRun, modelAnalysisService: {}, minParsedTextLength: 20,
    id: prefix => `${prefix}_http_approval`, now: () => at, cleanText: normalizer.cleanText, cleanPublicPageText,
    isUsableSourcePage: () => true, normalizeWikiText: normalizer.normalizeWikiText, normalizeCompanyIntroText: normalizer.normalizeCompanyIntroText,
    normalizeType: type => type, ensureDetailedCompanyIntro: normalizer.ensureDetailedCompanyIntro, selectSectionsForAnalysis: () => ({}),
    syncCompanyIntroSection: (type, sections, body) => syncCompanyIntroSection(type, sections, body, normalizer), normalizeSections: normalizer.normalizeSections,
    reviewCompanyFunding: async (...args) => {
      const result = await review.reviewCompanyFunding(...args);
      if (fault === "cancel-after-review") approvalController.abort(new Error("injected approval cancellation"));
      return result;
    },
    runRadarDraftApproval: (id, run) => createServerRadarModelBudgetRuntime(store).runDraftApproval(id, execution => {
      approvalController = new AbortController();
      execution.executionContext.signal = AbortSignal.any([execution.executionContext.signal, approvalController.signal]);
      return run(execution);
    }) });
  const createAuth = () => createAuthService({ readAuthState: async () => (await query("SELECT value FROM wiki_app_state WHERE key='http-approval-auth'")).rows[0]?.value || {},
    writeAuthState: state => withClient(client => writeAppStateValueWithClient(client, "http-approval-auth", state)) });
  const createRouter = (sendJson = json) => createApiRouter({ json: sendJson, readBodyJson, logApi() {}, authService: createAuth(), postgresWikiStore: store,
    entryWorkflowService: createWorkflow(), wikiLintService: { runLint: async () => ({ ok: true, fixture: true }) },
    recordEntryVersionFromState: async () => assert.fail("HTTP must reuse the transactionally recorded publication version"), readClientStateForResponse: mustNotRun });
  return { draftId, candidateKey, taskId, draft, createAuth, createRouter, readLedger, counts: () => ({ modelCalls, committed, entryWrites }),
    readDraft: () => drafts.readDraftById(draftId),
    source, readSource: () => sources.readSourceById(source.id),
    readCandidate: async () => (await query("SELECT * FROM wiki_financing_radar_candidates WHERE candidate_key=$1", [candidateKey])).rows[0],
    published: async () => (await query("SELECT data FROM wiki_entries WHERE data->>'title'=$1", [title])).rows.map(row => row.data),
    versions: async () => (await query("SELECT * FROM wiki_entry_versions WHERE entry_id IN (SELECT id FROM wiki_entries WHERE data->>'title'=$1)", [title])).rows,
    versionCount: async () => Number((await query("SELECT count(*) AS count FROM wiki_entry_versions WHERE source='radar_draft_publish'")).rows[0].count),
    blockVersionWrites: blocked => query(blocked
      ? "ALTER TABLE wiki_entry_versions ADD CONSTRAINT fixture_version_failure CHECK (source <> 'radar_draft_publish')"
      : "ALTER TABLE wiki_entry_versions DROP CONSTRAINT fixture_version_failure"),
    setFault: value => { fault = value; } };
}
module.exports = { createHttpApprovalFixture };
