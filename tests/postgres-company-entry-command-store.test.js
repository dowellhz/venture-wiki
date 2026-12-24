"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createPostgresCompanyEntryCommandStore
} = require("../storage/postgres/company/postgres-company-entry-command-store.js");

test("company entry field commands serialize concurrent derived writes without losing fields", async () => {
  let entry = {
    id: "company_1",
    type: "公司",
    title: "示例公司",
    sections: { 公司简介: "原始正文" },
    companyIntroData: { basicInfo: { 公司名称: "示例公司" } },
    peopleLinks: [],
    searchDocument: "AI 检索投影",
    searchDocumentMeta: { method: "ai", sourceHash: "source_hash_1" }
  };
  let revision = 3;
  let tail = Promise.resolve();
  const audits = [];
  const client = {
    query: async (sql) => {
      if (/SELECT data, revision/.test(sql)) {
        return { rows: [{ data: clone(entry), revision }] };
      }
      return { rows: [] };
    }
  };
  const store = createPostgresCompanyEntryCommandStore({
    withClient: (fn) => {
      const current = tail.then(() => fn(client));
      tail = current.catch(() => {});
      return current;
    },
    upsertEntryWithClient: async (_client, value) => {
      entry = clone(value);
      revision += 1;
      return revision;
    },
    prepareEntryForStorage: async (value) => ({ entry: value }),
    recordEntryVersionWithClient: async () => ({ ok: true, id: "version_4", versionNo: 4 }),
    appendOutboxEventWithClient: async () => {},
    appendAuditEventWithClient: async () => {},
    appendAuditEvent: async (...args) => audits.push(args)
  });

  const [classificationResult, peopleResult] = await Promise.all([
    store.applyCompanyDirectoryClassification({
      entryId: "company_1",
      classification: {
        method: "ai",
        categories: [{ level1: "企业服务", level2: "SaaS" }]
      },
      investmentField: "企业服务 / SaaS",
      expectedRevision: 3
    }),
    store.updateCompanyPeopleLinks("company_1", [{ personEntryId: "person_1", role: "CEO" }])
  ]);

  assert.equal(classificationResult.ok, true);
  assert.equal(peopleResult.ok, true);
  assert.equal(revision, 5);
  assert.equal(entry.sections.公司简介, "原始正文");
  assert.equal(entry.sections.投资领域, "企业服务 / SaaS");
  assert.equal(entry.directoryCategoryClassification.method, "ai");
  assert.equal(entry.peopleLinks[0].personEntryId, "person_1");
  assert.equal(entry.searchDocument, "AI 检索投影");
  assert.equal(entry.searchDocumentMeta.method, "ai");

  await store.updateEntrySearchDocument("company_1", {
    searchDocument: "搜索投影",
    searchDocumentMeta: { version: 1 }
  });
  await store.updateCompanyAutoRemediationState("company_1", { status: "scheduled" });

  assert.equal(entry.sections.公司简介, "原始正文");
  assert.equal(entry.peopleLinks[0].personEntryId, "person_1");
  assert.equal(entry.searchDocument, "搜索投影");
  assert.equal(entry.autoRemediation.status, "scheduled");
  assert.ok(audits.every(([event]) => event === "entry.command.write"));
});

test("company entry field command rejects an explicit stale revision", async () => {
  const audits = [];
  let writes = 0;
  const store = createPostgresCompanyEntryCommandStore({
    withClient: async (fn) => fn({
      query: async (sql) => /SELECT data, revision/.test(sql)
        ? { rows: [{ data: { id: "company_1", type: "公司" }, revision: 8 }] }
        : { rows: [] }
    }),
    upsertEntryWithClient: async () => { writes += 1; },
    appendAuditEvent: async (...args) => audits.push(args)
  });

  const result = await store.updateCompanyPeopleLinks("company_1", [], { expectedRevision: 7 });

  assert.equal(result.ok, false);
  assert.equal(result.code, "ENTRY_REVISION_CONFLICT");
  assert.equal(result.staleWriteRejected, true);
  assert.equal(writes, 0);
  assert.equal(audits[0][0], "entry.revision.conflict");
});

test("company directory classification rolls back version, entry and outbox when audit fails", async () => {
  const calls = [];
  const store = createPostgresCompanyEntryCommandStore({
    withClient: async (run) => run({
      query: async (sql) => {
        const operation = String(sql).trim().split(/\s+/)[0];
        if (["BEGIN", "COMMIT", "ROLLBACK"].includes(operation)) calls.push(operation);
        return sql.includes("SELECT data, revision")
          ? { rows: [{ data: { id: "company_1", type: "公司", sections: {} }, revision: 2 }] }
          : { rows: [] };
      }
    }),
    prepareEntryForStorage: async (entry) => ({ entry }),
    recordEntryVersionWithClient: async () => {
      calls.push("version");
      return { ok: true, id: "version_3", versionNo: 3 };
    },
    upsertEntryWithClient: async () => { calls.push("entry"); return 3; },
    appendOutboxEventWithClient: async () => { calls.push("outbox"); },
    appendAuditEventWithClient: async () => {
      calls.push("audit");
      throw new Error("audit failed");
    }
  });

  const result = await store.applyCompanyDirectoryClassification({
    entryId: "company_1",
    expectedRevision: 2,
    classification: { categories: [{ level1: "企业服务", level2: "SaaS" }] },
    investmentField: "企业服务 / SaaS"
  });

  assert.equal(result.ok, false);
  assert.match(result.error, /audit failed/);
  assert.deepEqual(calls, ["BEGIN", "version", "entry", "outbox", "audit", "ROLLBACK"]);
});

test("company region command updates only the region projection", async () => {
  let written = null;
  const store = createPostgresCompanyEntryCommandStore({
    withClient: async (run) => run({
      query: async (sql) => sql.includes("SELECT data")
        ? { rows: [{ data: { id: "company_1", type: "公司", title: "示例" }, revision: 3 }] }
        : { rows: [] }
    }),
    upsertEntryWithClient: async (_tx, entry) => { written = entry; },
    appendAuditEvent: async () => {}
  });

  const result = await store.updateCompanyRegion("company_1", {
    companyRegion: "CN",
    companyRegionDetails: { countryCode: "CN", classifierVersion: 2 }
  }, { expectedRevision: 3, owner: "company.region.backfill" });

  assert.equal(result.ok, true);
  assert.equal(written.companyRegion, "CN");
  assert.deepEqual(written.companyRegionDetails, { countryCode: "CN", classifierVersion: 2 });
  assert.equal(written.title, "示例");
});

test("company profile isolation commits version, entry, outbox and audit atomically", async () => {
  const calls = [];
  const current = { id: "company_1", type: "公司", title: "示例", sections: { 公司简介: "保留正文" } };
  const store = createPostgresCompanyEntryCommandStore({
    withClient: async (run) => run({
      query: async (sql) => {
        const operation = String(sql).trim().split(/\s+/)[0];
        if (["BEGIN", "COMMIT", "ROLLBACK"].includes(operation)) calls.push(operation);
        return sql.includes("SELECT data, revision")
          ? { rows: [{ data: current, revision: 6 }] }
          : { rows: [] };
      }
    }),
    prepareEntryForStorage: async (entry) => ({ entry }),
    recordEntryVersionWithClient: async () => ({ ok: true, id: "version_7", versionNo: 7 }),
    upsertEntryWithClient: async (_tx, entry) => { calls.push(entry); return 7; },
    appendOutboxEventWithClient: async (_tx, event) => calls.push(event),
    appendAuditEventWithClient: async (_tx, event) => calls.push(event)
  });

  const result = await store.updateCompanyProfileIsolation("company_1", {
    companyProfileQuality: { blocking: true, isolation: { code: "entity_conflict" } },
    updatedAt: "2026-10-05T00:00:00.000Z"
  }, { expectedRevision: 6, actor: "tester" });

  assert.equal(result.ok, true);
  assert.equal(result.versionId, "version_7");
  assert.equal(calls.find((item) => item?.sections)?.sections.公司简介, "保留正文");
  assert.equal(calls.find((item) => item?.eventType === "entry.updated.v1").aggregateRevision, 7);
  assert.equal(calls.find((item) => item?.type === "company.profile_v2.isolated").detail.contentPreserved, true);
  assert.deepEqual(calls.filter((item) => typeof item === "string"), ["BEGIN", "COMMIT"]);
});

test("company funding participant repair commits rollback version and entry atomically", async () => {
  const queries = [];
  let written = null;
  const current = { id: "company_1", type: "公司", title: "示例", fundingEvents: [{ id: "old" }] };
  const next = { ...current, fundingEvents: [{ id: "repaired" }] };
  const store = createPostgresCompanyEntryCommandStore({
    withClient: async (run) => run({
      query: async (sql) => {
        queries.push(sql.trim().split(/\s+/).slice(0, 3).join(" "));
        if (sql.includes("SELECT data, revision")) return { rows: [{ data: current, revision: 4 }] };
        return { rows: [] };
      }
    }),
    upsertEntryWithClient: async (_tx, entry) => { written = entry; },
    recordEntryVersionWithClient: async (_tx, payload) => {
      assert.deepEqual(payload.entry, current);
      return { ok: true, id: "version_5", versionNo: 5 };
    }
  });

  const result = await store.commitCompanyFundingParticipantRepair({
    entryId: "company_1",
    nextEntry: next,
    expectedRevision: 4
  });

  assert.equal(result.ok, true);
  assert.equal(result.versionId, "version_5");
  assert.deepEqual(written, next);
  assert.equal(queries[0], "BEGIN");
  assert.equal(queries.at(-1), "COMMIT");
});

test("company funding participant repair rejects a stale reviewed plan", async () => {
  let versions = 0;
  let writes = 0;
  const store = createPostgresCompanyEntryCommandStore({
    withClient: async (run) => run({
      query: async (sql) => sql.includes("SELECT data, revision")
        ? { rows: [{ data: { id: "company_1", type: "公司" }, revision: 7 }] }
        : { rows: [] }
    }),
    upsertEntryWithClient: async () => { writes += 1; },
    recordEntryVersionWithClient: async () => { versions += 1; return { ok: true }; }
  });

  const result = await store.commitCompanyFundingParticipantRepair({
    entryId: "company_1",
    nextEntry: { id: "company_1", type: "公司" },
    expectedRevision: 6
  });

  assert.equal(result.ok, false);
  assert.equal(result.code, "ENTRY_REVISION_CONFLICT");
  assert.equal(versions, 0);
  assert.equal(writes, 0);
});

test("company profile v2 backfill commits every derived projection with version and outbox", async () => {
  const calls = [];
  const before = { id: "company_1", type: "公司", title: "示例", entryRevision: 4 };
  const nextEntry = {
    ...before,
    sections: { 公司简介: "简介" },
    companyIdentity: { canonicalIdentityKey: "company:example" },
    companyProfile: { schemaVersion: 2 },
    companyProfileQuality: { score: 90 },
    companyProfileProjection: { sourceRevision: "profile-r1" },
    fundingProjection: { sourceRevision: "funding-r1" }
  };
  const store = createPostgresCompanyEntryCommandStore({
    withClient: async (run) => run({
      query: async (sql) => {
        const operation = String(sql).trim().split(/\s+/)[0];
        if (["BEGIN", "COMMIT", "ROLLBACK"].includes(operation)) calls.push(operation);
        return sql.includes("SELECT data, revision")
          ? { rows: [{ data: { id: "company_1", type: "公司", title: "示例" }, revision: 4 }] }
          : { rows: [] };
      }
    }),
    prepareEntryForStorage: async (entry) => ({ entry: { ...entry, entryRevision: undefined } }),
    upsertEntryWithClient: async (_tx, entry) => { calls.push(entry); return 5; },
    recordEntryVersionWithClient: async () => ({ ok: true, id: "version_5", versionNo: 5 }),
    appendOutboxEventWithClient: async (_tx, event) => calls.push(event),
    appendAuditEventWithClient: async (_tx, event) => calls.push(event)
  });

  const result = await store.commitCompanyProfileV2Backfill({ before, nextEntry });

  assert.equal(result.ok, true);
  assert.equal(result.versionId, "version_5");
  assert.equal(calls.find((value) => value?.eventType === "entry.updated.v1").aggregateRevision, 5);
  assert.equal(calls.find((value) => value?.type === "company.profile_v2.entry_committed").detail.versionId, "version_5");
  assert.deepEqual(calls.filter((value) => typeof value === "string"), ["BEGIN", "COMMIT"]);
});

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

test("classification rejects changed input and rolls back a lease expiring after write", async () => {
  const entry = { id: "entry", type: "公司", status: "已发布", summary: "current" };
  for (const scenario of ["stale", "expired", "wrong-job", "success"]) {
    const commands = [];
    let writes = 0;
    let fences = 0;
    const store = createPostgresCompanyEntryCommandStore({
      withClient: fn => fn({ query: async sql => {
        commands.push(sql);
        if (sql.includes("execution_owner")) return { rows: ++fences > 1 && scenario === "expired" ? [] : [{ id: "job" }] };
        if (sql.includes("SELECT job_type")) return { rows: [{ job_type: scenario === "wrong-job" ? "other" : "company-directory-classification", payload: { entryId: "entry" } }] };
        if (sql.includes("SELECT data, revision")) return { rows: [{ data: entry, revision: 3 }] };
        return { rows: [] };
      } }),
      upsertEntryWithClient: async () => { writes++; }
    });
    const result = await store.applyCompanyDirectoryClassification({ entryId: "entry",
      classification: { categories: ["software"] }, executionLease: { jobId: "job", leaseId: "lease" },
      expectedEntry: scenario === "stale" ? { ...entry, summary: "old" } : entry });
    assert.equal(result.ok, scenario === "success", scenario);
    assert.equal(writes, ["expired", "success"].includes(scenario) ? 1 : 0);
    if (scenario === "expired") {
      assert.equal(result.code, "JOB_EXECUTION_LEASE_LOST");
      assert.equal(commands.at(-1), "ROLLBACK");
    }
    if (scenario === "stale") assert.equal(result.code, "ENTRY_REVISION_CONFLICT");
  }
});

test("classification locks configured taxonomy and rejects a changed tree before writing", async () => {
  const taxonomy = [{ level1: "软件", level2: ["企业软件"] }];
  for (const mode of ["configured", "fallback", "changed"]) {
    const commands = [];
    let writes = 0;
    const store = createPostgresCompanyEntryCommandStore({ fallbackTaxonomy: taxonomy,
      withClient: fn => fn({ query: async sql => {
        commands.push(sql);
        if (sql.includes("SELECT data, revision")) return { rows: [{ data: { id: "entry", type: "公司" }, revision: 1 }] };
        if (sql.includes("SELECT value")) return { rows: [{ value: mode === "fallback" ? [] : taxonomy }] };
        return { rows: [] };
      } }), upsertEntryWithClient: async () => { writes++; }
    });
    const result = await store.applyCompanyDirectoryClassification({ entryId: "entry", classification: { categories: ["software"] },
      expectedTaxonomy: mode === "changed" ? [{ level1: "软件", level2: ["旧分类"] }] : taxonomy });
    assert.equal(result.ok, mode !== "changed");
    assert.equal(writes, mode === "changed" ? 0 : 1);
    assert.ok(commands.some(sql => sql.includes("FOR SHARE")));
    if (mode === "changed") {
      assert.equal(result.code, "CLASSIFICATION_TAXONOMY_CONFLICT");
      assert.equal(commands.at(-1), "ROLLBACK");
    }
  }
});
