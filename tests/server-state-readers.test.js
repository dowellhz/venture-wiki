const { lintSourceVersion } = require("../storage/postgres/postgres-lint-source-writer.js");
const assert = require("node:assert/strict");
const test = require("node:test");
const { createLintAccess, createServerStateAccess, toClientState, toClientStateCore } = require("../server/server-state-readers.js");

test("file-mode client state preserves US company directory refs", () => {
  const state = {
    entries: [],
    drafts: [],
    sources: [],
    pipeline: [],
    usCompanyEntries: [{
      id: "us_company_1",
      entryId: "us_company_1",
      nameEn: "Smoke AI",
      publishedUsCompanyId: "us_company_1"
    }]
  };

  assert.deepEqual(toClientState(state).usCompanyEntries, state.usCompanyEntries);
  assert.deepEqual(toClientStateCore(state).usCompanyEntries, state.usCompanyEntries);
});

test("postgres lint access exposes entry and source record writers", async () => {
  const writes = [];
  const access = createLintAccess({
    stateStore: {},
    readState: async () => ({}),
    writeState: async () => {},
    isPostgresStorageEnabled: () => true,
    postgresWikiStore: {
      writeEntryRecord: async () => assert.fail("unconditional entry write is forbidden"),
      commitLintApplyTarget: async ({ finding, expectedRevision, expectedSourceVersion }) => {
        if (finding.targetType === "source") {
          assert.equal(expectedSourceVersion, lintSourceVersion({ id: "source1" }));
          writes.push(["source", finding.targetId]);
          return { ok: true, sourceVersion: expectedSourceVersion };
        }
        writes.push(["entry", finding.targetId]);
        assert.equal(expectedRevision, 4);
        return { ok: true, entryRevision: 5 };
      },
      writeSourceRecord: async (source) => writes.push(["source", source.id])
    }
  });

  await access.writeLintEntryRecord({ id: "entry1", entryRevision: 4 });
  await access.writeLintSourceRecord({ id: "source1", lintSourceVersion: lintSourceVersion({ id: "source1" }) });
  assert.deepEqual(writes, [["entry", "entry1"], ["source", "source1"]]);
});

test("postgres client reads fail closed when a targeted repository method is unavailable", async () => {
  let fullStateReads = 0;
  const access = createServerStateAccess({
    stateStore: { externalizeState: async (state) => state },
    sourceContentStore: {},
    postgresBackedStateAccess: {
      readState: async () => { fullStateReads += 1; return {}; },
      writeState: async () => {}
    },
    postgresWikiStore: {},
    featureFlags: { isEnabled: () => true },
    runtimeRefs: {},
    featureFlagKey: "postgres"
  });

  await assert.rejects(() => access.readClientState(), /readClientState.*full-state fallback is disabled/);
  assert.equal(fullStateReads, 0);
});

test("server state access exposes retrying auth mutation for concurrent sessions", async () => {
  let revision = 1;
  let writes = 0;
  const access = createServerStateAccess({
    stateStore: { externalizeState: async (state) => state },
    sourceContentStore: {},
    postgresBackedStateAccess: { readState: async () => ({}), writeState: async () => {} },
    postgresWikiStore: {
      readAuthState: async () => ({ users: [], authSessions: [], revision }),
      writeAuthState: async (state, { expectedRevision }) => {
        writes += 1;
        if (writes === 1) {
          revision = 2;
          return { ok: false, code: "auth_revision_conflict", error: "conflict" };
        }
        assert.equal(expectedRevision, 2);
        revision = 3;
        return { ...state, revision };
      }
    },
    featureFlags: { isEnabled: () => true },
    runtimeRefs: {},
    featureFlagKey: "postgres"
  });

  const result = await access.mutateAuthState((state) => ({
    ...state,
    authSessions: [{ tokenHash: "session", username: "admin", expiresAt: Date.now() + 1000 }]
  }));

  assert.equal(writes, 2);
  assert.equal(result.revision, 3);
});

test("postgres lint writes do not mirror the legacy file state", async () => {
  let fileReads = 0;
  let fileWrites = 0;
  const access = createLintAccess({
    stateStore: {
      readState: async () => { fileReads += 1; return {}; },
      writeState: async () => { fileWrites += 1; }
    },
    readState: async () => ({}),
    isPostgresStorageEnabled: () => true,
    postgresWikiStore: {
      writeLintConfig: async () => {},
      writeLintState: async () => {}
    }
  });

  await access.writeLintConfigState({ enabled: true });
  await access.writeLintState({ lintHealth: { ok: true } });
  assert.equal(fileReads, 0);
  assert.equal(fileWrites, 0);
});

test("postgres lint config never falls back to file state when owner methods are unavailable", async () => {
  let fileReads = 0;
  let fileWrites = 0;
  const access = createLintAccess({
    stateStore: {
      readState: async () => { fileReads += 1; return { lintConfig: { enabled: true } }; },
      writeState: async () => { fileWrites += 1; }
    },
    readState: async () => { fileReads += 1; return {}; },
    isPostgresStorageEnabled: () => true,
    postgresWikiStore: {}
  });

  await assert.rejects(() => access.readLintConfigState(), /readLintConfig.*full-state fallback is disabled/);
  await assert.rejects(() => access.writeLintConfigState({ enabled: true }), /writeLintConfig.*full-state fallback is disabled/);
  await assert.rejects(() => access.writeLintState({ lintHealth: {} }), /writeLintState.*full-state fallback is disabled/);
  assert.equal(fileReads, 0);
  assert.equal(fileWrites, 0);
});

test("versioned lint repairs use conditional commit even without a lint snapshot", async () => {
  const calls = [];
  const store = { writeSourceRecord: async () => assert.fail("unconditional write"), writeEntryRecord: async () => assert.fail("unconditional write"),
    commitLintApplyTarget: async value => { calls.push(value); return { ok: false, code: "LINT_REPAIR_INPUT_CONFLICT" }; } };
  const access = createServerStateAccess({ stateStore: { externalizeState: async state => state }, sourceContentStore: {},
    postgresBackedStateAccess: { readState: async () => ({}), writeState: async () => {} }, postgresWikiStore: store,
    featureFlags: { isEnabled: () => true }, runtimeRefs: {}, featureFlagKey: "postgres" });
  const input = { finding: { targetId: "e", targetType: "entry" }, state: { entries: [{ id: "e" }] }, expectedRevision: 4, expectedSourceVersions: [{ id: "s", version: "a".repeat(64) }] };
  assert.equal((await access.writeLintApplyTarget(input)).code, "LINT_REPAIR_INPUT_CONFLICT");
  assert.deepEqual(calls[0], input);
});
