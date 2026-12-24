"use strict";
const assert = require("node:assert/strict");
const { createAuthService } = require("../../auth/auth-service.js");
const { createApiRouter } = require("../../routes/api-router.js");
const { json, readBodyJson } = require("../../shared/http-utils.js");
const { createPostgresEntryReadStore } = require("../../storage/postgres/postgres-entry-read-access.js");
const { createPostgresSourceStore } = require("../../storage/postgres/postgres-source-record-access.js");
const { createPostgresJobStore } = require("../../storage/postgres/postgres-job-store.js");
const { createPostgresLintStore } = require("../../storage/postgres/postgres-lint-store.js");
const { writeAppStateValueWithClient } = require("../../storage/postgres/postgres-wiki-utils.js");
const { createPostgresFactAuditStore } = require("../../storage/postgres/quality/postgres-fact-audit-store.js");
const { createPostgresRemediationResultStore } = require("../../storage/postgres/quality/postgres-remediation-result-store.js");
const { createPostgresRemediationStatusStore } = require("../../storage/postgres/quality/postgres-remediation-status-store.js");
const { upsertEntryWithClient } = require("../../storage/postgres/postgres-entry-write-store.js");
const { createWikiLintService } = require("../../quality/wiki-lint-service.js");
const { createWikiLintRemediationRoutingService } = require("../../quality/wiki-lint-remediation-routing-service.js");
const { createPostgresRadarModelBudgetStore } = require("../../storage/postgres/radar/postgres-radar-model-budget-store.js");
const { createFinancingModelBudgetSessionService } = require("../../radar-company/financing-model-budget-session-service.js");
const { createFinancingPublishedEntryBudgetContextService } = require("../../radar-company/financing-published-entry-budget-context-service.js");
const { createModelCallBudgetService } = require("../../ai/model-call-budget-service.js");
const { createWikiLintRemediationRuntime } = require("../wiki-lint-remediation-runtime.js");
const { createWikiLintPatchGeneratorService } = require("../../quality/wiki-lint-patch-generator-service.js");
const { createIngestWorkerService } = require("../../ingest/ingest-worker-service.js");

async function createHttpRemediationFixture({ query, withClient, options, seed = true }) {
  const entryId = "!!!http-repair-entry", findingId = "!!!http-repair-finding";
  const taskId = "http-repair-original-business", candidateKey = "http-repair-candidate";
  const title = "HTTP恢复样例", url = "https://fixture.invalid/company";
  const entry = { id: entryId, title, type: "公司", status: "已发布", summary: "已保存正文", sourceIds: ["http-repair-source"], sections: { 成立时间: "" } };
  const finding = { id: findingId, title, targetId: entryId, targetType: "entry", category: "company_field_gap", status: "open", detail: { missingFields: ["成立时间"] } };
  const ledgerKey = `radar-model-budget-v1:${taskId}`;
  if (seed) {
  await query("INSERT INTO wiki_entries (id,data) VALUES ($1,$2::jsonb)", [entryId, JSON.stringify(entry)]);
  await query("INSERT INTO wiki_sources_core (id,data) VALUES ('http-repair-source',$1::jsonb)", [JSON.stringify({ id: "http-repair-source", parsedText: `${title}注册设立于2026年6月。` })]);
  await query("INSERT INTO wiki_lint_findings (id,status,data) VALUES ($1,'open',$2::jsonb)", [findingId, JSON.stringify(finding)]);
  await query("INSERT INTO wiki_financing_radar_candidates (candidate_key,data,workflow_outcome) VALUES ($1,$2::jsonb,'published')",
    [candidateKey, JSON.stringify({ autoIngestEntryId: entryId, autoIngestTaskId: taskId })]);
  const ledger = { version: 1, taskId, limits: { maxCalls: 2, maxTokens: 200000, maxDurationMs: 86400000 }, startedAt: Date.now(), calls: [], requestOutputTokenLimit: 256 };
  await query(`INSERT INTO wiki_pipeline_stage_checkpoints (task_id,namespace,owner_type,owner_id,status,design_version,revision,data)
    VALUES ($1,'radar-model-budget-v1','radar_candidate',$2,'running','1',1,$3::jsonb)`, [ledgerKey, candidateKey, JSON.stringify(ledger)]);
  }
  const readAppStateValues = async keys => Object.fromEntries((await query("SELECT key,value FROM wiki_app_state WHERE key=ANY($1::text[])", [keys])).rows.map(row => [row.key,row.value]));
  const jobs = createPostgresJobStore({ query, withClient, getPool: async () => ({ query }), ensureSchema: async () => {} });
  const lint = createPostgresLintStore({ query, withClient, getPool: async () => ({ query }), ensureSchema: async () => {}, readAppStateValues,
    writeAppStateValueWithClient, dateOrNull: value => value ? new Date(value) : null });
  const results = createPostgresRemediationResultStore({ withClient, prepareEntryForStorage: async value => ({ entry: value }),
    upsertEntryWithClient: (client, value) => upsertEntryWithClient(client, value, options) });
  const store = { ...jobs, ...lint, ...results, ...createPostgresEntryReadStore({ query }), ...createPostgresSourceStore({ query }), ...createPostgresFactAuditStore({ withClient }), ...createPostgresRemediationStatusStore({ query }) };
  const readBody = async () => (await query("SELECT data FROM wiki_entries WHERE id=$1", [entryId])).rows[0].data;
  const readLedger = async () => (await query("SELECT data FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1", [ledgerKey])).rows[0].data;
  const createAuth = () => createAuthService({ readAuthState: async () => (await readAppStateValues(["http-recovery-auth"]))["http-recovery-auth"] || {},
    writeAuthState: state => withClient(client => writeAppStateValueWithClient(client,"http-recovery-auth",state)) });
  const mustNotRun = () => assert.fail("fixture must not use full state fallback or ordinary-company generation");
  function createRouter(sendJson = json) {
    const remediationService = createWikiLintRemediationRoutingService({ store, directService: { remediateFindings: mustNotRun } });
    const wikiLintService = createWikiLintService({ readState: mustNotRun, writeState: mustNotRun,
      readLintApplyState: lint.readLintState, writeLintState: lint.writeLintState,
      readLintApplyTarget: async ({ finding: target }) => {
        const snapshot = await results.readRemediationSnapshot({ entryId: target.targetId, findingId: target.id });
        return { entries: [snapshot.entry], sources: snapshot.sources };
      }, remediationService });
    return createApiRouter({ json: sendJson, readBodyJson, logApi() {}, authService: createAuth(), postgresWikiStore: store, wikiLintService });
  }
  let modelCalls = 0, searches = 0, runtimeLoads = 0;
  function createWorker(fault = "", onFault) {
    const budgets = createPostgresRadarModelBudgetStore({ withClient });
    const budgetSessions = createFinancingModelBudgetSessionService({ store: budgets, createBudgetService: createModelCallBudgetService });
    const budget = createFinancingPublishedEntryBudgetContextService({ kind: "remediation-job", budgetSessions, readBinding: budgets.readRadarRemediationBudgetBinding });
    const patchGeneratorService = createWikiLintPatchGeneratorService({ getModelConfig: () => ({ apiKey: "isolated-test", model: "fixture", baseUrl: "https://fixture.invalid" }),
      fetchImpl: async () => {
        modelCalls++;
        return { ok: true, json: async () => ({ usage: { total_tokens: 50 }, choices: [{ message: { content: JSON.stringify({ patch: { confidence: 0.95,
          operations: [{ op: "set", path: "sections.成立时间", after: "2026年6月", sourceRefs: [url] }] } }) } }] }) };
      } });
    const runtime = createWikiLintRemediationRuntime({ store: { ...store, persistRemediationResult: async command => {
      if (fault === "before-commit") {
        if (onFault) await onFault();
        throw new Error("fixture crash before result commit");
      }
      const saved = await results.persistRemediationResult(command);
      assert.equal(saved.ok, true, saved.error);
      if (fault === "after-commit") {
        if (onFault) await onFault();
        throw new Error("fixture response lost after result commit");
      }
      return saved;
    } }, budgetRuntime: { prepareRemediation: budget.prepare }, patchGeneratorService,
    getResearchRuntime: async () => { runtimeLoads++; return { checkpointRevision: "isolated-search-v1", crawlerService: {
      fetchCompanyInfoByQueries: async () => { searches++; return { pages: [{ url, title, rawText: `${title}注册设立于2026年6月。` }], urls: [url] }; }
    } }; } });
    return createIngestWorkerService({ lifecycle: {}, persistentJobStore: store, wikiLintRemediationJobService: runtime });
  }
  async function claim(jobId, leaseId) {
    const current = await jobs.findJob(jobId);
    const claimed = await jobs.claimJob(jobId, { expectedVersion: current.version, leaseId });
    assert.equal(claimed?.id, jobId);
    let persisted = claimed;
    const context = { executionLease: { jobId, leaseId }, checkpointData: structuredClone(claimed.checkpoint || {}), checkpoint: async update => {
      const saved = await jobs.upsertJob({ ...persisted, checkpoint: { ...persisted.checkpoint, ...update } });
      assert.equal(saved.conflict, undefined);
      persisted = saved;
      return { ok: true };
    } };
    return { job: claimed, context };
  }
  return { entryId, findingId, taskId, entry, jobs, store, createAuth, createRouter, createWorker, claim, readBody, readLedger,
    counts: () => ({ modelCalls, searches, runtimeLoads }), expireLease: jobId => query("UPDATE wiki_jobs SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1", [jobId]) };
}
module.exports = { createHttpRemediationFixture };
