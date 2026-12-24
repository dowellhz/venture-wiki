"use strict";

const assert = require("node:assert/strict");
const { fork } = require("node:child_process");
const { Pool } = require("pg");
const { executeCompanyModelRequest } = require("../../ai/company-model-checkpoint-request.js");
const { createUsRadarDiscoveryEventExtractorService } = require("../../us-company/ai/discovery-event-extractor-service.js");
const { createUsCompanyCandidateRepository } = require("../../us-company/candidate-repository.js");
const { createUsCompanyDiscoveryEventModelRuntimeService } = require("../../us-company/discovery-event-model-runtime-service.js");
const { createUsCompanyDiscoveryEventProcessingService } = require("../../us-company/discovery-event-processing-service.js");
const { createUsCompanyEnrichmentModelRuntimeService } = require("../../us-company/enrichment-model-runtime-service.js");
const { createUsCompanyOwnedEnrichmentRunner } = require("../../us-company/enrichment-owned-execution-service.js");
const { createPostgresUsCompanyRadarStore } = require("../../storage/postgres/postgres-us-company-radar-store.js");
const {
  createPostgresUsCompanyDiscoveryEventStore
} = require("../../storage/postgres/us-company/postgres-us-company-discovery-event-store.js");
const { dateOrNull } = require("../../storage/postgres/postgres-wiki-utils.js");
const { writeStderr } = require("../../shared/cli-output.js");

const CANDIDATE_ID = "us-process-candidate";
const EVENT_KEY = "us-process-event";
const MODES = new Set(["candidate", "event"]);
const FAULTS = new Set(["", "candidate-after-model-checkpoint", "event-after-model-checkpoint"]);

function parseTarget(args) {
  const [host, port, schema, mode, fault] = args;
  if (args.length !== 5 || host !== "/tmp" || !/^\d+$/.test(port || "") || +port < 1 || +port > 65535
    || !/^rag_recovery_check_\d+$/.test(schema || "") || !MODES.has(mode) || !FAULTS.has(fault)
    || fault && !fault.startsWith(`${mode}-`)) {
    throw new Error("Invalid disposable US radar recovery worker target");
  }
  return { target: { host, port: +port, database: "postgres" }, schema, mode, fault };
}

function runProcess({ target, schema, mode, fault = "" }) {
  const args = [target.host, String(target.port), schema, mode, fault];
  parseTarget(args);
  return new Promise((resolve, reject) => {
    const child = fork(__filename, args, { stdio: ["ignore", "ignore", "pipe", "ipc"] });
    let report;
    let failure;
    let stderr = "";
    const expectedPhase = fault || `${mode}-completed`;
    const timer = setTimeout(() => {
      failure = new Error(`US radar ${mode} recovery worker exceeded 30s deadline`);
      child.kill("SIGKILL");
    }, 30000);
    child.stderr.on("data", chunk => { stderr = (stderr + chunk).slice(-8000); });
    child.on("error", error => { failure = error; });
    child.on("message", message => {
      if (report || message.phase !== expectedPhase) {
        failure = new Error(`Unexpected US radar barrier: ${message.phase}; ${JSON.stringify(message)}`);
      }
      else report = message;
      if (fault || failure) child.kill("SIGKILL");
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      if (failure) return reject(failure);
      if (!report || (fault ? signal !== "SIGKILL" : code !== 0)) {
        return reject(new Error(`US radar ${mode} worker failed: ${code}/${signal}: ${stderr}`));
      }
      resolve(report);
    });
  });
}

async function verifyUsCompanyRadarRecoveryProcess({ query, target, schema }) {
  await seedCandidate(query);
  const firstCandidate = await runProcess({
    target,
    schema,
    mode: "candidate",
    fault: "candidate-after-model-checkpoint"
  });
  assert.deepEqual({ searches: firstCandidate.searches, models: firstCandidate.models }, { searches: 1, models: 1 });
  let candidate = await readCandidate(query);
  assert.equal(candidate.enrichmentStatus, "running");
  assert.equal(Object.keys(candidate.enrichmentModelExecution.checkpointData.usCompanyEnrichmentSearch.units).length, 1);
  assert.equal(candidate.enrichmentModelExecution.modelBudget.calls.length, 1);
  assert.ok(Object.keys(candidate.enrichmentModelExecution.checkpointData)
    .some(key => key.startsWith("companyModelResult_")));

  const resumedCandidate = await runProcess({ target, schema, mode: "candidate" });
  assert.deepEqual({ searches: resumedCandidate.searches, models: resumedCandidate.models }, { searches: 0, models: 0 });
  candidate = await readCandidate(query);
  assert.equal(candidate.enrichmentStatus, "succeeded");
  assert.equal(candidate.enrichmentRunId, "");
  assert.equal(candidate.enrichmentModelExecution.modelBudget.calls.length, 1);

  await seedEvent(query);
  const firstEvent = await runProcess({
    target,
    schema,
    mode: "event",
    fault: "event-after-model-checkpoint"
  });
  assert.equal(firstEvent.models, 1);
  let event = await readEvent(query);
  assert.equal(event.status, "extracting");
  const staleAttemptId = event.processingAttemptId;
  assert.equal(event.modelExecution.modelBudget.calls.length, 1);
  assert.ok(Object.keys(event.modelExecution.checkpointData).some(key => key.startsWith("companyModelResult_")));
  await query(`UPDATE wiki_us_company_discovery_events
    SET data=jsonb_set(data, '{processingStartedAt}', to_jsonb('2000-01-01T00:00:00.000Z'::text), true)
    WHERE event_key=$1`, [EVENT_KEY]);

  const resumedEvent = await runProcess({ target, schema, mode: "event" });
  assert.equal(resumedEvent.models, 0);
  event = await readEvent(query);
  assert.equal(event.status, "entity_resolved");
  assert.notEqual(event.processingAttemptId, staleAttemptId);
  assert.equal(event.modelExecution.modelBudget.calls.length, 1);
  assert.equal((await query("SELECT count(*)::int AS count FROM wiki_us_company_entity_candidates")).rows[0].count, 1);
  const staleWrite = await query(`UPDATE wiki_us_company_discovery_events
    SET data=data || '{"staleWrite":true}'::jsonb
    WHERE event_key=$1 AND status='extracting' AND data->>'processingAttemptId'=$2 RETURNING id`,
  [EVENT_KEY, staleAttemptId]);
  assert.equal(staleWrite.rows.length, 0);
}

async function worker(args) {
  const { target, schema, mode, fault } = parseTarget(args);
  const pool = new Pool({ ...target, options: `-c search_path=${schema},public -c statement_timeout=10000` });
  const query = pool.query.bind(pool);
  const withClient = async run => {
    const client = await pool.connect();
    try { return await run(client); } finally { client.release(); }
  };
  try {
    const result = mode === "candidate"
      ? await runCandidateWorker({ query, withClient, fault })
      : await runEventWorker({ query, withClient, fault });
    process.send({ phase: `${mode}-completed`, ...result });
    await pool.end();
    process.disconnect();
  } finally {
    if (!pool.ended) await pool.end().catch(() => {});
  }
}

async function runCandidateWorker({ query, withClient, fault }) {
  let searches = 0;
  let models = 0;
  const store = createPostgresUsCompanyRadarStore({ query, withClient, dateOrNull });
  const repository = createUsCompanyCandidateRepository({ candidateStore: store });
  const runtime = createUsCompanyEnrichmentModelRuntimeService({ repository });
  const enrichmentService = {
    enrichCandidate: async (candidate, context) => {
      const search = await context.searchCheckpoint.run({
        provider: "BingDirect",
        operation: "bing-web-parsed-v1",
        query: "Process AI funding",
        url: "https://www.bing.com/search?q=Process+AI+funding"
      }, async () => ({ pages: [{ url: "https://process.example/funding", title: "Process AI funding" }],
        sourceText: `search-${++searches}` }));
      const model = await executeCompanyModelRequest(modelRequest({
        context,
        operation: "us_company_radar_normalize",
        onFetch: () => { models += 1; },
        value: { nameEn: "Process AI", confidence: 0.95 }
      }), "us-radar:candidate-normalization");
      if (fault === "candidate-after-model-checkpoint") await barrier(fault, { searches, models });
      return { ...candidate, ...model.value, status: "enriched", sourceEvidence: search.pages };
    }
  };
  const runner = createUsCompanyOwnedEnrichmentRunner({
    enrichmentService,
    prepareEnrichmentExecution: runtime.prepare,
    getSearchRuntimeRevision: () => "us-process-search-v1"
  });
  const candidate = await repository.findById(CANDIDATE_ID);
  const result = await runner.run(candidate, [], { maxEnrichmentAttempts: 3 });
  return { searches, models, status: result.enrichmentStatus, error: result.enrichmentError || "" };
}

async function runEventWorker({ query, withClient, fault }) {
  let models = 0;
  const store = createPostgresUsCompanyDiscoveryEventStore({ query, withClient });
  const runtime = createUsCompanyDiscoveryEventModelRuntimeService({ store });
  const actualExtractor = createUsRadarDiscoveryEventExtractorService({
    getModelConfig: () => modelConfig(),
    appendAuditEvent: async () => {},
    signalWithTimeout,
    modelRequestUrl: () => "https://model.test/chat",
    parseJsonObject: JSON.parse,
    fetchImpl: async () => {
      models += 1;
      return modelResponse(discoveryValue());
    },
    readRuntimeEnv: () => "",
    recordUsage: async () => {}
  });
  const service = createUsCompanyDiscoveryEventProcessingService({
    store,
    prepareModelExecution: runtime.prepare,
    extractor: async (event, context) => {
      const extraction = await actualExtractor.extractUsCompanyDiscoveryEvent(event, context);
      if (fault === "event-after-model-checkpoint") await barrier(fault, { models });
      return extraction;
    },
    now: () => "2026-09-30T08:00:00.000Z",
    id: prefix => `${prefix}_process`
  });
  const summary = await service.processPending({ limit: 1, staleAfterMinutes: 1 });
  assert.equal(summary.persistenceFailed, 0);
  assert.equal(summary.processed, 1);
  return { models };
}

function modelRequest({ context, operation, onFetch, value }) {
  return {
    config: modelConfig(),
    apiKey: "key",
    operation,
    messages: [{ role: "user", content: "stable process recovery input" }],
    responseFormat: { type: "json_object" },
    timeoutMs: 10000,
    maxAttempts: 1,
    context,
    signalWithTimeout,
    appendAuditEvent: async () => {},
    fetchImpl: async () => { onFetch(); return modelResponse(value); },
    modelRequestUrl: () => "https://model.test/chat",
    recordUsage: async () => {},
    readRuntimeEnv: () => "",
    tracePrompt: async () => {},
    traceResponse: async () => {},
    parseResponse: payload => JSON.parse(payload.choices[0].message.content)
  };
}

function modelConfig() {
  return { apiKey: "key", model: "process-model", provider: "deepseek", requiresApiKey: true };
}

function modelResponse(value) {
  return { ok: true, json: async () => ({
    choices: [{ message: { content: JSON.stringify(value) } }],
    usage: { total_tokens: 17 }
  }) };
}

function discoveryValue() {
  const sourceUrl = "https://example.test/process-funding";
  return {
    classification: "operating_company_funding",
    reasonZh: "来源明确披露融资",
    events: [{
      companyName: "Process Event AI",
      aliases: [],
      website: "https://process-event.example",
      country: "United Kingdom",
      fundingDate: "2026-09-29",
      fundingRound: "seed",
      fundingAmount: "$12M",
      fundingAmountScope: "round",
      investors: ["Process Ventures"],
      isOperatingCompany: true,
      confidence: 0.95,
      evidence: [
        { field: "company_name", quote: "Process Event AI", sourceUrl },
        { field: "funding_event", quote: "raised $12M", sourceUrl }
      ]
    }]
  };
}

function signalWithTimeout() {
  return { signal: undefined, timedOut: () => false, clear() {} };
}

async function barrier(phase, detail) {
  process.send({ phase, ...detail });
  await new Promise(() => {});
}

async function seedCandidate(query) {
  const candidate = {
    id: CANDIDATE_ID,
    nameEn: "Process AI",
    status: "enrichment_pending",
    enrichmentStatus: "running",
    enrichmentRunId: "us-process-attempt",
    enrichmentAttempts: 0,
    firstSeenAt: "2026-09-30T00:00:00.000Z",
    updatedAt: "2026-09-30T00:00:00.000Z",
    workflowRevision: 1
  };
  await query(`INSERT INTO wiki_us_company_radar_candidates
    (id,company_name,status,updated_at,revision,data) VALUES($1,$2,$3,$4,1,$5::jsonb)`,
  [candidate.id, candidate.nameEn, candidate.status, candidate.updatedAt, JSON.stringify(candidate)]);
}

async function seedEvent(query) {
  const event = {
    id: "us-process-event-id",
    eventKey: EVENT_KEY,
    status: "discovered",
    sourceId: "process-source",
    sourceUrl: "https://example.test/process-funding",
    sourceTitle: "Process Event AI raises $12M",
    sourceSummary: "Process Event AI raised $12M in a seed round.",
    firstSeenAt: "2026-09-30T00:00:00.000Z",
    lastSeenAt: "2026-09-30T00:00:00.000Z",
    occurrenceCount: 1
  };
  await query(`INSERT INTO wiki_us_company_discovery_events
    (id,event_key,status,company_name,source_url,normalized_url,first_seen_at,last_seen_at,data)
    VALUES($1,$2,'discovered','',$3,$3,$4,$4,$5::jsonb)`,
  [event.id, event.eventKey, event.sourceUrl, event.firstSeenAt, JSON.stringify(event)]);
}

async function readCandidate(query) {
  return (await query("SELECT data FROM wiki_us_company_radar_candidates WHERE id=$1", [CANDIDATE_ID])).rows[0].data;
}

async function readEvent(query) {
  return (await query("SELECT data FROM wiki_us_company_discovery_events WHERE event_key=$1", [EVENT_KEY])).rows[0].data;
}

if (require.main === module) worker(process.argv.slice(2)).catch(error => {
  writeStderr(error.stack || error);
  process.exitCode = 1;
});

module.exports = { parseTarget, runProcess, verifyUsCompanyRadarRecoveryProcess };
