const assert = require("node:assert/strict");
const test = require("node:test");
const {
  findRadarCompanyEntry,
  reconcileRadarCandidatesWithEntries,
  reconcileFinancingRadarState
} = require("../radar-company/state.js");

test("radar state links candidates to existing company entries by title", () => {
  const entries = [{ id: "entry_1", type: "公司", title: "DeepSeek", companyAliases: [] }];
  const candidates = [{
    id: "candidate_1",
    companyName: "DeepSeek",
    sourceUrl: "https://example.com/deepseek",
    status: "新公司，待入库",
    autoIngestStatus: "running"
  }];

  const reconciled = reconcileRadarCandidatesWithEntries(candidates, entries, { now: "2026-06-21T00:00:00.000Z" });

  assert.equal(reconciled.length, 1);
  assert.equal(reconciled[0].entryId, "entry_1");
  assert.equal(reconciled[0].entryTitle, "DeepSeek");
  assert.equal(reconciled[0].status, "已存在，已入库");
  assert.equal(reconciled[0].autoIngestStatus, "succeeded");
  assert.equal(reconciled[0].autoIngestEntryId, "entry_1");
  assert.equal(reconciled[0].autoIngestError, "");
});

test("radar state keeps a discovered financing event active for an existing company", () => {
  const entries = [{ id: "entry_1", type: "公司", title: "星河智能" }];
  const [candidate] = reconcileRadarCandidatesWithEntries([{
    id: "candidate_existing_update",
    companyName: "星河智能",
    entryId: "entry_1",
    status: "已存在，待更新融资历史",
    autoIngestStatus: ""
  }], entries, { now: "2026-08-17T00:00:00.000Z" });

  assert.equal(candidate.status, "已存在，待更新融资历史");
  assert.equal(candidate.workflow.stage, "discovered");
  assert.equal(candidate.workflow.outcome, "pending");
  assert.equal(candidate.autoIngestEntryId, "");
});

test("radar state does not finish a running update merely because its target company exists", () => {
  const entries = [{ id: "entry_1", type: "公司", title: "星河智能" }];
  const [candidate] = reconcileRadarCandidatesWithEntries([{
    id: "candidate_existing_update",
    companyName: "星河智能",
    entryId: "entry_1",
    status: "已存在，待更新融资历史",
    autoIngestStatus: "running",
    workflow: { stage: "generating", outcome: "pending", nextAction: "continue_generation" }
  }], entries, { now: "2026-08-17T00:00:00.000Z" });

  assert.equal(candidate.status, "已存在，待更新融资历史");
  assert.equal(candidate.autoIngestStatus, "running");
  assert.equal(candidate.workflow.stage, "generating");
});

test("radar state dedupes duplicate candidates and keeps the linked record", () => {
  const entries = [{ id: "entry_1", type: "公司", title: "DeepSeek", companyAliases: [] }];
  const candidates = [
    {
      id: "candidate_old",
      companyName: "DeepSeek",
      sourceUrl: "https://example.com/deepseek?from=a",
      status: "新公司，待入库",
      autoIngestStatus: "running"
    },
    {
      id: "candidate_new",
      companyName: "DeepSeek",
      sourceUrl: "https://example.com/deepseek?from=b",
      status: "已存在，待更新融资历史",
      entryId: "entry_1",
      autoIngestStatus: "succeeded"
    }
  ];

  const reconciled = reconcileRadarCandidatesWithEntries(candidates, entries);

  assert.equal(reconciled.length, 1);
  assert.equal(reconciled[0].entryId, "entry_1");
  assert.equal(reconciled[0].autoIngestStatus, "succeeded");
});

test("radar state matches company aliases", () => {
  const entries = [{ id: "entry_1", type: "公司", title: "星辰天合", companyAliases: ["XSKY"] }];
  assert.equal(findRadarCompanyEntry("XSKY", entries)?.id, "entry_1");
});

test("radar state matches headline-polluted candidate names by known alias", () => {
  const entries = [{ id: "entry_1", type: "公司", title: "DaxAI大咖机器人", companyAliases: ["大咖机器人", "DaxAI Robot"] }];
  assert.equal(findRadarCompanyEntry("大咖机器人首年四轮数亿融资", entries)?.id, "entry_1");
});

test("radar state does not treat Super.com and SuperPlane as the same company", () => {
  const entries = [{ id: "entry_superplane", type: "公司", title: "SuperPlane", companyAliases: [] }];
  assert.equal(findRadarCompanyEntry("Super.com", entries), null);
});

test("radar state clears stale entry links after company deletion", () => {
  const candidates = [{
    id: "candidate_1",
    companyName: "逆矩阵科技",
    sourceUrl: "https://example.com/news",
    status: "已存在，已入库",
    entryId: "entry_deleted",
    entryTitle: "逆矩阵科技",
    autoIngestStatus: "succeeded",
    autoIngestEntryId: "entry_deleted"
  }];

  const reconciled = reconcileRadarCandidatesWithEntries(candidates, [], { now: "2026-06-21T00:00:00.000Z" });

  assert.equal(reconciled.length, 1);
  assert.equal(reconciled[0].entryId, "");
  assert.equal(reconciled[0].entryTitle, "");
  assert.equal(reconciled[0].autoIngestEntryId, "");
  assert.equal(reconciled[0].autoIngestStatus, "");
  assert.equal(reconciled[0].status, "新公司，待入库");
});

test("radar state preserves an explicit entry-deletion suppression", () => {
  const candidates = [{
    id: "candidate_1",
    companyName: "Acme",
    sourceUrl: "https://example.com/acme",
    status: "已归档",
    entryId: "entry_deleted",
    autoIngestStatus: "suppressed",
    autoIngestEntryId: "entry_deleted",
    autoIngestSuppression: {
      blocked: true,
      code: "entry-deleted",
      entryId: "entry_deleted",
      reason: "人工删除"
    }
  }];

  const [candidate] = reconcileRadarCandidatesWithEntries(candidates, []);

  assert.equal(candidate.status, "已归档");
  assert.equal(candidate.entryId, "");
  assert.equal(candidate.autoIngestEntryId, "");
  assert.equal(candidate.autoIngestStatus, "suppressed");
  assert.equal(candidate.autoIngestSuppression.reason, "人工删除");
});

test("radar state reconciliation restores a structured AI canonical candidate name", () => {
  const state = {
    entries: [],
    financingRadar: {
      candidates: [{
        id: "candidate_gravie",
        companyName: "Gravie2",
        rawCompanyName: "Gravie2",
        originalCompanyName: "Gravie2",
        sourceUrl: "https://example.com/gravie-funding",
        status: "新公司，待入库",
        candidateNameCorrection: {
          status: "corrected",
          canonicalName: "Gravie",
          confidence: 0.95
        }
      }]
    }
  };

  const result = reconcileFinancingRadarState(state, { now: "2026-08-02T02:50:00.000Z" });

  assert.equal(result.changed, true);
  assert.equal(result.candidates[0].companyName, "Gravie");
  assert.equal(result.candidates[0].rawCompanyName, "Gravie");
  assert.equal(result.candidates[0].originalCompanyName, "Gravie2");
  assert.equal(result.candidates[0].autoIngestStatus, "");
});

test("radar state reconciliation returns updated state only when needed", () => {
  const state = {
    entries: [{ id: "entry_1", type: "公司", title: "DeepSeek" }],
    financingRadar: {
      updatedAt: "",
      candidates: [{ companyName: "DeepSeek", sourceUrl: "https://example.com/deepseek", autoIngestStatus: "running" }]
    }
  };

  const result = reconcileFinancingRadarState(state, { now: "2026-06-21T00:00:00.000Z" });

  assert.equal(result.changed, true);
  assert.equal(result.state.financingRadar.updatedAt, "2026-06-21T00:00:00.000Z");
  assert.equal(result.state.financingRadar.candidates[0].status, "已存在，已入库");
});

test("radar state reconciliation is idempotent after the first transition", () => {
  const initial = {
    entries: [{ id: "entry_1", type: "公司", title: "DeepSeek" }],
    financingRadar: {
      updatedAt: "",
      candidates: [{
        companyName: "DeepSeek",
        sourceUrl: "https://example.com/deepseek",
        autoIngestStatus: "running"
      }]
    }
  };

  const first = reconcileFinancingRadarState(initial, { now: "2026-06-21T00:00:00.000Z" });
  const second = reconcileFinancingRadarState(first.state, { now: "2026-06-21T01:00:00.000Z" });

  assert.equal(first.changed, true);
  assert.equal(second.changed, false);
  assert.equal(
    second.state.financingRadar.candidates[0].workflow.updatedAt,
    "2026-06-21T00:00:00.000Z"
  );
});

test("postgres-preserving reconciliation leaves terminal and blocked candidates untouched", () => {
  const entries = [{ id: "entry_1", type: "公司", title: "终态公司" }];
  for (const outcome of ["published", "archived", "failed", "blocked"]) {
    const candidate = {
      id: `candidate_${outcome}`,
      companyName: "终态公司",
      status: "保留状态",
      workflow: { stage: "manual_review", outcome }
    };
    const [reconciled] = reconcileRadarCandidatesWithEntries([candidate], entries, { preserveRecords: true });
    assert.strictEqual(reconciled, candidate);
  }
});

test("radar state ignores workflow object property order", () => {
  const first = reconcileFinancingRadarState({
    entries: [],
    financingRadar: {
      candidates: [{ companyName: "Acme", sourceUrl: "https://example.com/acme" }]
    }
  });
  const normalized = first.state.financingRadar.candidates[0];
  const candidate = {
    ...normalized,
    workflow: Object.fromEntries(Object.entries(normalized.workflow).reverse())
  };

  const result = reconcileFinancingRadarState({
    entries: [],
    financingRadar: { candidates: [candidate] }
  });

  assert.equal(result.changed, false);
});
