"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresUsCompanyRadarStore } = require("../storage/postgres/postgres-us-company-radar-store.js");

test("radar snapshots preserve concurrent inserts and delete only explicitly selected candidates", async () => {
  const calls = [];
  const client = { query: async (sql, params) => { calls.push({ sql, params }); return { rows: [] }; } };
  const store = createPostgresUsCompanyRadarStore({ withClient: async (run) => run(client),
    query: client.query, dateOrNull: (value) => value || null });
  await store.writeUsCompanyRadarState({ candidates: [], runs: [] });
  assert.equal(calls.some(({ sql }) => sql.includes("DELETE")), false);
  calls.length = 0;
  await store.writeUsCompanyRadarState({ candidates: [], runs: [{ id: "r", status: "succeeded" }], deletedCandidateIds: ["removed"] });
  const deletion = calls.find(({ sql }) => sql.includes("DELETE"));
  assert.deepEqual(deletion.params, [["removed"]]);
  const meta = JSON.parse(calls.find(({ sql }) => sql.includes("INSERT INTO wiki_us_company_config")).params[0]);
  assert.equal(meta.deletedCandidateIds, undefined);
  assert.match(calls.find(({ sql }) => sql.includes("INSERT INTO wiki_us_company_radar_runs")).sql, /status NOT IN \('completed', 'succeeded'\)/);
});

test("US radar store preserves shared decision objects without mistaking them for cycles", async () => {
  const calls = [];
  const client = {
    query: async (sql, params = []) => {
      calls.push({ sql, params });
      return { rows: [] };
    }
  };
  const store = createPostgresUsCompanyRadarStore({
    query: client.query,
    withClient: async (callback) => callback(client),
    dateOrNull: (value) => value || null
  });
  const decision = {
    action: "hold",
    missing: ["至少 2 个融资字段"],
    evaluatedAt: "2026-07-16T00:00:00.000Z"
  };

  await store.writeUsCompanyRadarState({
    candidates: [{
      id: "candidate_1",
      companyName: "Citizen Health",
      decisions: [decision],
      automationDecision: decision
    }]
  });

  const insert = calls.find(({ sql }) => sql.includes("INSERT INTO wiki_us_company_radar_candidates"));
  const stored = JSON.parse(insert.params[8]);
  assert.deepEqual(stored.automationDecision, decision);
  assert.deepEqual(stored.decisions, [decision]);
});

test("US radar store still replaces real cyclic references defensively", async () => {
  const calls = [];
  const client = {
    query: async (sql, params = []) => {
      calls.push({ sql, params });
      return { rows: [] };
    }
  };
  const store = createPostgresUsCompanyRadarStore({
    query: client.query,
    withClient: async (callback) => callback(client),
    dateOrNull: (value) => value || null
  });
  const cyclic = { action: "hold" };
  cyclic.self = cyclic;

  await store.writeUsCompanyRadarState({ candidates: [{ id: "candidate_1", automationDecision: cyclic }] });

  const insert = calls.find(({ sql }) => sql.includes("INSERT INTO wiki_us_company_radar_candidates"));
  assert.equal(JSON.parse(insert.params[8]).automationDecision.self, null);
});

test("US radar candidate command store increments a locked revision", async () => {
  const calls = [];
  const client = {
    query: async (sql, params = []) => {
      calls.push({ sql, params });
      if (sql.includes("SELECT revision")) return { rows: [{ revision: "3" }] };
      return { rows: [] };
    }
  };
  const store = createPostgresUsCompanyRadarStore({
    query: client.query,
    withClient: async (callback) => callback(client),
    dateOrNull: (value) => value || null
  });
  const result = await store.commitUsCompanyRadarCandidate({
    id: "candidate_1",
    companyName: "Acme",
    status: "linked_existing",
    workflowRevision: 4,
    updatedAt: "2026-08-12T06:00:00.000Z"
  }, { expectedRevision: 3 });

  assert.equal(result.ok, true);
  assert.equal(result.revision, 4);
  assert.equal(result.candidate.workflowRevision, 4);
  const update = calls.find(({ sql }) => sql.includes("UPDATE wiki_us_company_radar_candidates"));
  assert.equal(update.params[6], 4);
  assert.equal(JSON.parse(update.params[7]).workflowRevision, 4);
});

test("US radar candidate command store rejects stale writes before update", async () => {
  const calls = [];
  const client = {
    query: async (sql, params = []) => {
      calls.push({ sql, params });
      return sql.includes("SELECT revision") ? { rows: [{ revision: "4" }] } : { rows: [] };
    }
  };
  const store = createPostgresUsCompanyRadarStore({
    query: client.query,
    withClient: async (callback) => callback(client),
    dateOrNull: (value) => value || null
  });
  const result = await store.commitUsCompanyRadarCandidate({ id: "candidate_1" }, { expectedRevision: 3 });

  assert.equal(result.ok, false);
  assert.equal(result.code, "US_CANDIDATE_REVISION_CONFLICT");
  assert.equal(result.actualRevision, 4);
  assert.equal(calls.some(({ sql }) => sql.includes("UPDATE wiki_us_company_radar_candidates")), false);
});

test("US radar candidate command store can seed a versioned publish checkpoint", async () => {
  const calls = [];
  const client = {
    query: async (sql, params = []) => {
      calls.push({ sql, params });
      if (sql.includes("SELECT revision")) return { rows: [] };
      if (sql.includes("RETURNING id")) return { rows: [{ id: "candidate_new" }] };
      return { rows: [] };
    }
  };
  const store = createPostgresUsCompanyRadarStore({
    query: client.query,
    withClient: async (callback) => callback(client),
    dateOrNull: (value) => value || null
  });

  const result = await store.commitUsCompanyRadarCandidate({
    id: "candidate_new",
    nameEn: "New AI",
    ingestStatus: "running",
    workflowRevision: 1,
    updatedAt: "2026-08-20T00:00:00.000Z"
  }, { expectedRevision: 0, allowCreate: true });

  assert.equal(result.ok, true);
  assert.equal(result.revision, 1);
  assert.equal(calls.some(({ sql }) => sql.includes("ON CONFLICT (id) DO NOTHING")), true);
});

test("candidate-only processing writes only changed rows, without serializing retained evidence or stale metadata", async () => {
  const ids = [];
  const rows = Array.from({ length: 1463 }, (_, i) => ({ data: {
    id: String(i), status: "evidence_pending",
    evidence: { toJSON() { assert.fail("unchanged evidence must not be serialized"); } }
  } }));
  const query = async (sql, params) => {
    if (sql.includes("SELECT data FROM wiki_us_company_radar_candidates")) return { rows };
    if (sql.includes("INSERT INTO wiki_us_company_radar_candidates")) ids.push(params[0]);
    assert.doesNotMatch(sql, /INSERT INTO wiki_us_company_config|wiki_us_company_radar_runs/);
    return { rows: [] };
  };
  const store = createPostgresUsCompanyRadarStore({ query, withClient: run => run({ query }), dateOrNull: () => null });
  const state = await store.readUsCompanyRadarState({ candidatesOnly: true });
  const candidates = state.candidates.map(row => ({ ...row }));
  candidates[123] = { id: "123", status: "running" };
  await store.writeUsCompanyRadarState({ ...state, candidates });
  await store.writeUsCompanyRadarState({ ...state, candidates });
  assert.deepEqual(ids, ["123"]);
  await assert.rejects(store.writeUsCompanyRadarState({ ...state, replaceSnapshot: true }), /partial/);
});

test("radar page excludes large model execution logs and reuses the latest run in its ordered page", async () => {
  const calls = [];
  const store = createPostgresUsCompanyRadarStore({ query: async sql => {
    calls.push(sql);
    return { rows: sql.includes("FROM wiki_us_company_radar_runs") && sql.includes("ORDER BY")
      ? [{ data: { id: "latest" } }] : [] };
  } });
  for (const pageView of [true, false]) {
    calls.length = 0;
    const result = await store.readUsCompanyRadarStatusState({ pageView });
    const candidates = calls.find(sql => sql.includes("FROM wiki_us_company_radar_candidates") && sql.includes("ORDER BY sort_order"));
    assert.ok(candidates);
    assert.equal(candidates.includes("data - 'enrichmentModelExecution'"), pageView);
    assert.equal(calls.filter(sql => sql.includes("FROM wiki_us_company_radar_runs") && sql.includes("ORDER BY")).length, 1);
    assert.equal(result.latestRun.id, "latest");
  }
});
