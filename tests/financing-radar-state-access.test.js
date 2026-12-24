const assert = require("node:assert/strict");
const test = require("node:test");
const { createFinancingRadarStateAccess } = require("../radar-company/financing-radar-state-access.js");

test("enabled Postgres never falls back to app-state or local storage when a dedicated capability is missing", async () => {
  const forbidden = () => assert.fail("legacy fallback must not execute");
  const access = createFinancingRadarStateAccess({ postgresWikiStore: {
    isEnabled: () => true, readAppStateValue: forbidden, readCompanyEntryRefs: async () => []
  }, localRadarStateAdapter: {
    readRuntimeState: forbidden, findEntryById: forbidden, readDraftById: forbidden,
    readLatestCompanyDraftByTitle: forbidden, readSourcesByIds: forbidden, writeDraftRecord: forbidden
  } });
  for (const [method, args, capability] of [
    ["readRadarRuntimeState", [], "readFinancingRadarState"],
    ["findEntryById", ["entry"], "readEntryById"],
    ["readDraftById", ["draft"], "readDraftById"],
    ["readLatestCompanyDraftByTitle", ["Company"], "readLatestCompanyDraftByTitle"],
    ["readSourcesByIds", [["source"]], "readSourcesByIds"],
    ["writeDraftRecord", [{ id: "draft" }], "writeDraftRecord"]
  ]) await assert.rejects(access[method](...args), { code: "RADAR_STORAGE_CAPABILITY_UNAVAILABLE", capability });
});

test("authoritative read failure propagates without treating legacy data as current state", async () => {
  const error = new Error("Postgres read failed");
  const access = createFinancingRadarStateAccess({ postgresWikiStore: {
    isEnabled: () => true, readFinancingRadarState: async () => { throw error; }, readCompanyEntryRefs: async () => [],
    readAppStateValue: () => assert.fail("cannot use historical state")
  }, localRadarStateAdapter: { readRuntimeState: () => assert.fail("cannot use local state") } });
  await assert.rejects(access.readReconciledState(), error);
});

test("financing radar state access reads dedicated postgres radar state and rejects aggregate writes", async () => {
  let radar = { candidates: [{ id: "candidate_1", companyName: "测试公司" }], runs: [] };
  const access = createFinancingRadarStateAccess({
    postgresWikiStore: {
      isEnabled: () => true,
      readFinancingRadarState: async () => radar,
      writeFinancingRadarState: async (next) => {
        radar = next;
      },
      readCompanyEntryRefs: async () => [{ id: "entry_1", title: "测试公司", type: "公司" }],
      readEntryById: async (entryId) => ({ id: entryId, title: "测试公司" }),
      readDraftById: async (draftId) => ({ id: draftId, title: "测试草稿" }),
      readSourcesByIds: async (sourceIds) => sourceIds.map((id) => ({ id })),
      writeDraftRecord: async (draft) => ({ ok: true, draftId: draft.id }),
      readLatestCompanyDraftByTitle: async (title, qualityProfile) => ({
        id: "draft_latest",
        title,
        qualityProfile
      })
    },
    stateAccess: {
      readState: async () => {
        throw new Error("full state should not be read");
      },
      writeState: async () => {
        throw new Error("full state should not be written");
      }
    },
    getRuntimeEnvValue: () => ""
  });

  const state = await access.readRadarRuntimeState();
  assert.equal(state.financingRadar.candidates[0].id, "candidate_1");
  assert.equal(state.entries[0].id, "entry_1");

  await assert.rejects(access.writeRadarState({ candidates: [], runs: [] }), /禁止整批/);
  assert.equal(radar.candidates.length, 1);
  assert.equal((await access.findEntryById("entry_1")).id, "entry_1");
  assert.equal((await access.readDraftById("draft_1")).id, "draft_1");
  assert.deepEqual(await access.readSourcesByIds(["source_1"]), [{ id: "source_1" }]);
  assert.equal((await access.writeDraftRecord({ id: "draft_1" })).ok, true);
  assert.equal((await access.readLatestCompanyDraftByTitle("测试公司", "financing_radar")).id, "draft_latest");
});

test("financing radar state access canonicalizes names before guarded scan persistence", async () => {
  let persisted = null;
  const access = createFinancingRadarStateAccess({
    postgresWikiStore: {
      isEnabled: () => true,
      writeFinancingRadarScan: async (next) => {
        persisted = next;
        return { ok: true };
      }
    },
    getRuntimeEnvValue: () => ""
  });

  await access.writeRadarScan({ financingRadar: { candidates: [] } }, {
    candidates: [{
      id: "candidate_gravie",
      companyName: "Gravie2",
      rawCompanyName: "Gravie2",
      sourceUrl: "https://example.com/gravie-funding",
      candidateNameCorrection: {
        status: "corrected",
        canonicalName: "Gravie",
        confidence: 0.95
      }
    }]
  });

  assert.equal(persisted.candidates[0].companyName, "Gravie");
  assert.equal(persisted.candidates[0].rawCompanyName, "Gravie");
  assert.equal(persisted.candidates[0].originalCompanyName, "Gravie2");
});

test("financing radar local state stays readable but rejects state and draft writes", async () => {
  const auditEvents = [];
  let state = {
    entries: [{ id: "entry_1", title: "测试公司" }],
    drafts: [
      { id: "draft_1", title: "测试草稿" },
      {
        id: "draft_latest",
        title: "测试公司",
        type: "公司",
        qualityProfile: "financing_radar",
        updatedAt: "2026-07-31T01:00:00.000Z"
      }
    ],
    sources: [{ id: "source_1", title: "融资雷达｜测试公司" }],
    financingRadar: { candidates: [{ id: "candidate_1" }], runs: [] }
  };
  const access = createFinancingRadarStateAccess({
    stateAccess: {
      readState: async () => state,
      writeState: async (nextState) => {
        state = nextState;
      }
    },
    appendAuditEvent: async (type, detail) => auditEvents.push({ type, detail }),
    getRuntimeEnvValue: () => ""
  });

  assert.equal((await access.readRadarRuntimeState()).financingRadar.candidates[0].id, "candidate_1");
  await assert.rejects(access.writeRadarState({ candidates: [], runs: [] }), { code: "RADAR_LOCAL_READ_ONLY" });
  assert.equal(state.financingRadar.candidates.length, 1);
  assert.equal((await access.findEntryById("entry_1")).title, "测试公司");
  assert.equal((await access.readDraftById("draft_1")).title, "测试草稿");
  assert.deepEqual(await access.readSourcesByIds(["source_1"]), [{ id: "source_1", title: "融资雷达｜测试公司" }]);
  await assert.rejects(access.writeDraftRecord({ id: "draft_1", title: "已回填草稿" }), { code: "RADAR_LOCAL_READ_ONLY" });
  assert.equal(state.drafts.find((draft) => draft.id === "draft_1").title, "测试草稿");
  assert.equal(
    (await access.readLatestCompanyDraftByTitle("测试公司", "financing_radar")).id,
    "draft_latest"
  );
  assert.deepEqual(auditEvents.map((event) => event.type), [
    "state.full_state_read_fallback",
    "state.full_state_read_fallback",
    "state.full_state_read_fallback",
    "state.full_state_read_fallback",
    "state.full_state_read_fallback"
  ]);
  assert.deepEqual(auditEvents.map((event) => event.detail.scope), [
    "financing.radar.worker.runtime_state",
    "financing.radar.worker.entry_by_id",
    "financing.radar.worker.draft_by_id",
    "financing.radar.worker.sources_by_ids",
    "financing.radar.worker.company_draft_by_title"
  ]);
});

test("postgres reconciliation patches original snapshots without deleting duplicate or unnamed records", async () => {
  const candidates = [
    { storageKey: "first", companyName: "测试公司", autoIngestStatus: "running", autoIngestJobId: "old" },
    { storageKey: "second", companyName: "测试公司", autoIngestStatus: "running", autoIngestJobId: "other" },
    { storageKey: "unnamed", companyName: "" }
  ];
  const patches = [];
  const audits = [];
  const access = createFinancingRadarStateAccess({
    postgresWikiStore: {
      isEnabled: () => true,
      readFinancingRadarState: async () => ({ candidates, runs: [{ id: "scan" }] }),
      readCompanyEntryRefs: async () => [{ id: "entry", title: "测试公司", type: "公司" }],
      patchFinancingRadarCandidate: async (snapshot, patch) => {
        patches.push({ snapshot, patch });
        return { ...snapshot, ...patch, committed: true };
      },
      writeFinancingRadarState: async () => assert.fail("read reconciliation must not replace aggregate")
    },
    appendAuditEvent: async (event, detail) => audits.push({ event, detail })
  });
  const state = await access.readReconciledState();
  assert.equal(patches.length, 2);
  assert.equal(patches[0].snapshot, candidates[0]);
  assert.equal(patches[1].snapshot, candidates[1]);
  assert.equal(patches[0].patch.autoIngestJobId, undefined);
  assert.equal(state.financingRadar.candidates.length, 3);
  assert.equal(state.financingRadar.candidates[0].autoIngestStatus, "succeeded");
  assert.equal(state.financingRadar.candidates[1].committed, true);
  assert.equal(state.financingRadar.candidates[2], candidates[2]);
  assert.deepEqual(state.financingRadar.runs, [{ id: "scan" }]);
  assert.equal(audits[0].detail.candidates, 2);
});

test("postgres read reconciliation preserves published references when company lookup cannot match", async () => {
  const candidates = [
    { storageKey: "published", companyName: "旧公司名", autoIngestStatus: "succeeded", entryId: "entry", autoIngestEntryId: "entry" },
    { storageKey: "workflow", companyName: "另一旧名", workflow: { stage: "published", outcome: "published" }, entryId: "second" }
  ];
  const access = createFinancingRadarStateAccess({
    postgresWikiStore: {
      isEnabled: () => true,
      readFinancingRadarState: async () => ({ candidates }),
      readCompanyEntryRefs: async () => [],
      patchFinancingRadarCandidate: async () => assert.fail("a lookup miss must not revoke publication"),
      writeFinancingRadarState: async () => assert.fail("must not replace aggregate")
    }
  });
  assert.deepEqual((await access.readReconciledState()).financingRadar.candidates, candidates);
});

test("postgres reconciliation rereads conflicts without applying stale decisions to new bindings", async () => {
  const original = { storageKey: "same", companyName: "测试公司", autoIngestStatus: "running", autoIngestJobId: "old" };
  const current = { ...original, autoIngestJobId: "new" };
  const added = { storageKey: "added", companyName: "新增公司" };
  let reads = 0;
  let writes = 0;
  const access = createFinancingRadarStateAccess({
    postgresWikiStore: {
      isEnabled: () => true,
      readFinancingRadarState: async () => ({ candidates: ++reads === 1 ? [original] : [current, added] }),
      readCompanyEntryRefs: async () => [{ id: "entry", title: "测试公司", type: "公司" }],
      patchFinancingRadarCandidate: async snapshot => {
        assert.equal(snapshot, original);
        writes += 1;
        return null;
      },
      writeFinancingRadarState: async () => assert.fail("must not fall back")
    },
    appendAuditEvent: async () => assert.fail("conflicts must not be audited as success")
  });
  const state = await access.readReconciledState();
  assert.deepEqual(state.financingRadar.candidates, [current, added]);
  assert.equal(reads, 2);
  assert.equal(writes, 1);
});

test("scan state access passes original snapshots to the incremental Postgres interface", async () => {
  const candidate = { storageKey: "existing", companyName: "公司" };
  const state = { financingRadar: { candidates: [candidate] } };
  const next = { candidates: [{ ...candidate, sourceText: "updated" }], runs: [{ id: "scan" }], lookbackDays: 7 };
  const executionLease = { jobId: "scan", leaseId: "lease" };
  const access = createFinancingRadarStateAccess({ postgresWikiStore: {
    isEnabled: () => true,
    writeFinancingRadarState: async () => assert.fail("scan must not replace the aggregate"),
    writeFinancingRadarScan: async input => {
      assert.equal(input.executionLease, executionLease);
      assert.equal(input.expectedCandidates[0], candidate);
      assert.deepEqual(input.candidates, next.candidates);
      assert.deepEqual(input.run, next.runs[0]);
      return { ok: true, conflicts: 1 };
    }
  } });
  assert.equal((await access.writeRadarScan(state, next, executionLease)).conflicts, 1);
});
