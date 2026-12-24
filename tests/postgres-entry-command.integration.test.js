"use strict";

const assert = require("node:assert/strict");
const { fork } = require("node:child_process");
const { once } = require("node:events");
const path = require("node:path");
const test = require("node:test");
const { createPostgresWikiStore } = require("../storage/postgres/postgres-wiki-store.js");
const {
  createPostgresSchemaMigrationRunner
} = require("../storage/postgres/migrations/postgres-schema-migration-runner.js");
const {
  loadPostgresSchemaMigrations
} = require("../storage/postgres/migrations/postgres-schema-migration-registry.js");

const databaseUrl = String(
  process.env.POSTGRES_COMMAND_TEST_DATABASE_URL
  || process.env.POSTGRES_MIGRATION_TEST_DATABASE_URL
  || ""
);
const databaseRequired = process.env.POSTGRES_COMMAND_TEST_REQUIRED === "1";

test("Entry commands reject stale concurrent writes and roll back every projection", {
  skip: !databaseUrl && !databaseRequired
}, async () => {
  assert.ok(databaseUrl, "POSTGRES_COMMAND_TEST_DATABASE_URL is required");
  const { Pool } = require("pg");
  const adminPool = new Pool({ connectionString: databaseUrl, max: 2 });
  const migrationPool = new Pool({ connectionString: databaseUrl, max: 2 });
  const schema = `entry_command_test_${process.pid}_${Date.now()}`;
  let store = null;
  await adminPool.query(`CREATE SCHEMA "${schema}"`);
  try {
    const scopedPool = createSchemaScopedPool(migrationPool, schema);
    const migrations = await loadPostgresSchemaMigrations();
    const migration = await createPostgresSchemaMigrationRunner({
      pool: scopedPool,
      migrations
    }).run({ apply: true });
    assert.equal(migration.ok, true, migration.error);

    store = createPostgresWikiStore({
      databaseUrl: withSearchPath(databaseUrl, schema),
      role: "entry-command-integration",
      entryStoragePreparer: async (entry) => ({ entry, industryReport: null }),
      investmentFieldTaxonomy: []
    });
    const created = await store.commitManualEntryCreation({
      entry: createEntry(),
      actor: "integration-test",
      reason: "create",
      source: "entry-command-integration"
    });
    assert.equal(created.ok, true, created.error);

    const companyCreated = await store.commitManualEntryCreation({
      entry: {
        ...createEntry(),
        id: "company-classification-real",
        title: "真实分类公司",
        type: "公司"
      },
      actor: "integration-test",
      reason: "create company",
      source: "company-classification-integration"
    });
    assert.equal(companyCreated.ok, true, companyCreated.error);
    const company = await store.readEntryById("company-classification-real");
    const classified = await store.applyCompanyDirectoryClassification({
      entryId: company.id,
      expectedRevision: company.entryRevision,
      classification: {
        method: "manual",
        categories: [{ level1: "企业服务", level2: "SaaS" }]
      },
      investmentField: "企业服务 / SaaS",
      actor: "integration-test",
      reason: "classify",
      source: "company-classification-integration",
      auditType: "company.directory_category_classification.integration"
    });
    assert.equal(classified.ok, true, classified.error);
    const classifiedCompany = await store.readEntryById(company.id);
    assert.equal(classifiedCompany.entryRevision, 1);
    assert.equal(classifiedCompany.sections.投资领域, "企业服务 / SaaS");
    assert.equal(classifiedCompany.currentVersionId, classified.versionId);
    const isolated = await store.updateCompanyProfileIsolation(company.id, {
      companyProfileQuality: {
        blocking: true,
        isolation: { code: "entity_conflict", status: "active", retryable: true }
      },
      updatedAt: "2026-10-05T01:00:00.000Z"
    }, {
      expectedRevision: classifiedCompany.entryRevision,
      actor: "integration-test",
      reason: "isolate",
      source: "company-isolation-integration"
    });
    assert.equal(isolated.ok, true, isolated.error);
    const isolatedCompany = await store.readEntryById(company.id);
    assert.equal(isolatedCompany.entryRevision, 2);
    assert.equal(isolatedCompany.companyProfileQuality.isolation.code, "entity_conflict");
    assert.equal(isolatedCompany.currentVersionId, isolated.versionId);

    const personCreated = await store.commitManualEntryCreation({
      entry: {
        ...createEntry(),
        id: "person-enrichment-real",
        title: "真实人物补全"
      },
      actor: "integration-test",
      reason: "create person",
      source: "person-enrichment-integration"
    });
    assert.equal(personCreated.ok, true, personCreated.error);
    const personBeforeEnrichment = await store.readEntryById("person-enrichment-real");
    const personEnrichment = await store.commitPersonEnrichmentMutation({
      person: {
        ...personBeforeEnrichment,
        personFacts: [{ id: "fact-real", factType: "current_role", status: "accepted" }],
        updatedAt: "2026-10-05T01:15:00.000Z"
      },
      changedCompanies: [{
        ...isolatedCompany,
        peopleLinks: [{ personEntryId: personBeforeEnrichment.id, personName: personBeforeEnrichment.title, role: "CEO" }]
      }],
      actor: "integration-test",
      reason: "accept person fact",
      source: "person-enrichment-integration"
    });
    assert.equal(personEnrichment.ok, true, personEnrichment.error);
    const enrichedPerson = await store.readEntryById(personBeforeEnrichment.id);
    const linkedCompany = await store.readEntryById(isolatedCompany.id);
    assert.equal(enrichedPerson.entryRevision, 1);
    assert.equal(enrichedPerson.currentVersionId, personEnrichment.versionId);
    assert.equal(enrichedPerson.personFacts[0].id, "fact-real");
    assert.equal(linkedCompany.entryRevision, 3);
    assert.equal(linkedCompany.peopleLinks[0].personEntryId, personBeforeEnrichment.id);
    const personCounts = await readPublicationCounts(store, enrichedPerson.id);
    const stalePersonMutation = await store.commitPersonEnrichmentMutation({
      person: { ...enrichedPerson, summary: "must-not-write" },
      changedCompanies: [{ ...isolatedCompany, peopleLinks: [] }],
      actor: "integration-test"
    });
    assert.equal(stalePersonMutation.code, "ENTRY_REVISION_CONFLICT");
    assert.equal(stalePersonMutation.entryId, isolatedCompany.id);
    assert.deepEqual(await readPublicationCounts(store, enrichedPerson.id), personCounts);
    assert.equal((await store.readEntryById(enrichedPerson.id)).summary, enrichedPerson.summary);

    const publicationDraft = createPublicationDraft("draft-publication-real");
    const draftWrite = await store.writeDraftRecord(publicationDraft);
    assert.equal(draftWrite.ok, true, draftWrite.error);
    const publication = await store.commitApprovedDraftState({
      draftId: publicationDraft.id,
      entry: createPublicationEntry("entry-publication-real"),
      publicationEvent: {
        actor: "integration-test",
        versionReason: "real publication",
        versionSource: "publication-integration",
        occurredAt: "2026-10-05T01:30:00.000Z"
      },
      qualityDecision: {
        actor: "integration-test",
        decidedAt: "2026-10-05T01:30:00.000Z",
        decision: {
          policyVersion: "entry-quality-policy-v1",
          profile: "default",
          outcome: "allowed",
          quality: { status: "passed", score: 100, findings: [] }
        }
      }
    });
    assert.equal(publication.ok, true, publication.error);
    const publishedEntry = await store.readEntryById("entry-publication-real");
    assert.equal(publishedEntry.currentVersionId, publication.versionId);
    assert.equal(publishedEntry.currentVersionNo, 1);
    assert.equal(await store.readDraftById(publicationDraft.id), null);
    assert.deepEqual(await readPublicationCounts(store, publishedEntry.id), { versions: 1, outbox: 1 });
    const savedQualityDecision = await store.readLatestEntryQualityDecision({
      subjectType: "entry",
      subjectId: publishedEntry.id
    });
    assert.equal(savedQualityDecision.decisionId, publication.qualityDecisionId);
    assert.equal(savedQualityDecision.outcome, "allowed");

    const rollbackDraft = createPublicationDraft("draft-publication-rollback");
    assert.equal((await store.writeDraftRecord(rollbackDraft)).ok, true);
    await installFailingPublicationVersionTrigger(store);
    const publicationFailure = await store.commitApprovedDraftState({
      draftId: rollbackDraft.id,
      entry: createPublicationEntry("entry-publication-rollback"),
      publicationEvent: { actor: "integration-test" }
    });
    assert.equal(publicationFailure.ok, false);
    assert.match(publicationFailure.error, /forced publication version failure/);
    assert.ok(await store.readDraftById(rollbackDraft.id));
    assert.equal(await store.readEntryById("entry-publication-rollback"), null);
    assert.deepEqual(await readPublicationCounts(store, "entry-publication-rollback"), { versions: 0, outbox: 0 });
    await store.query("DROP TRIGGER block_publication_version ON wiki_entry_versions");

    const current = await store.readEntryById("entry-command-real");
    const concurrent = await Promise.all([
      store.commitVersionedEntryMutation({
        entry: { ...current, summary: "winner-a" },
        actor: "integration-test",
        reason: "concurrent-a",
        source: "entry-command-integration-a",
        changedFields: ["summary"]
      }),
      store.commitVersionedEntryMutation({
        entry: { ...current, summary: "winner-b" },
        actor: "integration-test",
        reason: "concurrent-b",
        source: "entry-command-integration-b",
        changedFields: ["summary"]
      })
    ]);
    const successes = concurrent.filter((result) => result.ok === true);
    const conflicts = concurrent.filter((result) => result.code === "ENTRY_REVISION_CONFLICT");
    assert.equal(successes.length, 1);
    assert.equal(conflicts.length, 1);
    assert.equal(conflicts[0].staleWriteRejected, true);

    const committed = await store.readEntryById("entry-command-real");
    assert.equal(["winner-a", "winner-b"].includes(committed.summary), true);
    assert.equal(committed.entryRevision, 1);
    const beforeRollback = await readCommandCounts(store);
    assert.deepEqual(beforeRollback, { versions: 2, outbox: 2, audits: 2 });

    await installFailingAuditTrigger(store);
    const failed = await store.commitVersionedEntryMutation({
      entry: { ...committed, summary: "must-roll-back" },
      actor: "integration-test",
      reason: "forced rollback",
      source: "entry-command-integration-rollback",
      changedFields: ["summary"]
    });
    assert.equal(failed.ok, false);
    assert.match(failed.error, /forced audit failure/);
    assert.equal((await store.readEntryById("entry-command-real")).summary, committed.summary);
    assert.deepEqual(await readCommandCounts(store), beforeRollback);
    await store.query("DROP TRIGGER block_entry_command_audit ON wiki_audit_events");

    await installSleepingAuditTrigger(store);
    const child = fork(path.join(__dirname, "fixtures/postgres-entry-command-crash-child.js"), [], {
      env: {
        ...process.env,
        POSTGRES_COMMAND_CHILD_DATABASE_URL: withApplicationName(
          withSearchPath(databaseUrl, schema),
          "entry-command-crash-child"
        ),
        POSTGRES_COMMAND_CHILD_ENTRY: JSON.stringify({ ...committed, summary: "after-crash" })
      },
      silent: true
    });
    await waitForChildStart(child);
    await waitForDatabaseSleep(adminPool, "entry-command-crash-child");
    const exit = once(child, "exit");
    child.kill("SIGKILL");
    const [, signal] = await exit;
    assert.equal(signal, "SIGKILL");
    assert.equal((await store.readEntryById("entry-command-real")).summary, committed.summary);
    assert.deepEqual(await readCommandCounts(store), beforeRollback);
    await store.query("DROP TRIGGER sleep_entry_command_audit ON wiki_audit_events");

    const recovered = await store.commitEntryMaintenancePatch({
      entryId: committed.id,
      expectedRevision: committed.entryRevision,
      patch: { summary: "after-crash", title: "must-not-change" },
      actor: "integration-test",
      reason: "recover after process crash",
      source: "entry-command-integration-recovery",
      changedFields: ["summary"]
    });
    assert.equal(recovered.ok, true, recovered.error);
    assert.deepEqual(await readCommandCounts(store), { versions: 3, outbox: 3, audits: 3 });

    const sourceWrite = await store.writeSourceRecord({
      id: "source-command-real",
      title: "Source",
      type: "网页",
      usedBy: ["other-entry", { polluted: true }, "[object Object]"]
    });
    assert.equal(sourceWrite.ok, true, sourceWrite.error);
    const linked = await store.commitEntrySourceLinkMaintenance({
      entryId: committed.id,
      expectedRevision: 2,
      entryPatch: { sourceIds: ["source-command-real"] },
      sourcePatches: [{
        sourceId: "source-command-real",
        patch: { usedBy: [committed.id] }
      }]
    });
    assert.equal(linked.ok, true, linked.error);
    assert.deepEqual(await readCommandCounts(store), { versions: 4, outbox: 4, audits: 4 });

    await store.close();
    store = createPostgresWikiStore({
      databaseUrl: withSearchPath(databaseUrl, schema),
      role: "entry-command-restarted",
      entryStoragePreparer: async (entry) => ({ entry, industryReport: null }),
      investmentFieldTaxonomy: []
    });
    const restored = await store.readEntryById("entry-command-real");
    assert.equal(restored.summary, "after-crash");
    assert.equal(restored.title, "真实事务条目");
    assert.equal(restored.entryRevision, 3);
    assert.deepEqual(restored.sourceIds, ["source-command-real"]);
    assert.deepEqual(
      (await store.readSourceById("source-command-real")).usedBy,
      ["other-entry", "entry-command-real"]
    );
    assert.deepEqual(await readCommandCounts(store), { versions: 4, outbox: 4, audits: 4 });
  } finally {
    await store?.close?.().catch(() => {});
    await migrationPool.end();
    await adminPool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await adminPool.end();
  }
});

function createEntry() {
  return {
    id: "entry-command-real",
    title: "真实事务条目",
    type: "人物",
    status: "已发布",
    summary: "initial",
    sections: {},
    sourceIds: [],
    createdAt: "2026-10-05T00:00:00.000Z",
    updatedAt: "2026-10-05T00:00:00.000Z"
  };
}

function createPublicationDraft(id) {
  return {
    id,
    title: `发布草稿 ${id}`,
    type: "行业",
    status: "待审核",
    companyIntro: "可见正文",
    sourceIds: [],
    createdAt: "2026-10-05T01:00:00.000Z",
    updatedAt: "2026-10-05T01:00:00.000Z"
  };
}

function createPublicationEntry(id) {
  return {
    id,
    title: `发布条目 ${id}`,
    type: "行业",
    status: "已发布",
    companyIntro: "可见正文",
    sections: {},
    sourceIds: [],
    createdAt: "2026-10-05T01:30:00.000Z",
    updatedAt: "2026-10-05T01:30:00.000Z"
  };
}

async function readCommandCounts(store) {
  const result = await store.query(`
    SELECT
      (SELECT COUNT(*)::int FROM wiki_entry_versions WHERE entry_id = 'entry-command-real') AS versions,
      (SELECT COUNT(*)::int FROM wiki_outbox_events WHERE aggregate_id = 'entry-command-real') AS outbox,
      (SELECT COUNT(*)::int FROM wiki_audit_events WHERE detail->>'entryId' = 'entry-command-real') AS audits
  `);
  return result.rows[0];
}

async function readPublicationCounts(store, entryId) {
  const result = await store.query(`
    SELECT
      (SELECT COUNT(*)::int FROM wiki_entry_versions WHERE entry_id = $1) AS versions,
      (SELECT COUNT(*)::int FROM wiki_outbox_events WHERE aggregate_id = $1) AS outbox
  `, [entryId]);
  return result.rows[0];
}

async function installFailingPublicationVersionTrigger(store) {
  await store.query(`
    CREATE OR REPLACE FUNCTION fail_publication_version() RETURNS trigger
    LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.entry_id = 'entry-publication-rollback' THEN
        RAISE EXCEPTION 'forced publication version failure';
      END IF;
      RETURN NEW;
    END;
    $$
  `);
  await store.query(`
    CREATE TRIGGER block_publication_version
    BEFORE INSERT ON wiki_entry_versions
    FOR EACH ROW EXECUTE FUNCTION fail_publication_version()
  `);
}

async function installFailingAuditTrigger(store) {
  await store.query(`
    CREATE OR REPLACE FUNCTION fail_entry_command_audit() RETURNS trigger
    LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.event_type = 'entry.update' THEN
        RAISE EXCEPTION 'forced audit failure';
      END IF;
      RETURN NEW;
    END;
    $$
  `);
  await store.query(`
    CREATE TRIGGER block_entry_command_audit
    BEFORE INSERT ON wiki_audit_events
    FOR EACH ROW EXECUTE FUNCTION fail_entry_command_audit()
  `);
}

async function installSleepingAuditTrigger(store) {
  await store.query(`
    CREATE OR REPLACE FUNCTION sleep_entry_command_audit() RETURNS trigger
    LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.event_type = 'entry.update' THEN
        PERFORM pg_sleep(5);
      END IF;
      RETURN NEW;
    END;
    $$
  `);
  await store.query(`
    CREATE TRIGGER sleep_entry_command_audit
    BEFORE INSERT ON wiki_audit_events
    FOR EACH ROW EXECUTE FUNCTION sleep_entry_command_audit()
  `);
}

function waitForChildStart(child) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Entry command child did not start")), 5000);
    child.once("message", (message) => {
      if (message?.type !== "started") return;
      clearTimeout(timeout);
      resolve();
    });
    child.once("error", (error) => {
      clearTimeout(timeout);
      reject(error);
    });
  });
}

async function waitForDatabaseSleep(pool, applicationName) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const result = await pool.query(`
      SELECT 1
      FROM pg_stat_activity
      WHERE application_name = $1 AND wait_event = 'PgSleep'
      LIMIT 1
    `, [applicationName]);
    if (result.rowCount) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("Entry command child did not reach the transactional sleep point");
}

function createSchemaScopedPool(pool, schema) {
  return {
    async connect() {
      const client = await pool.connect();
      await client.query(`SET search_path TO "${schema}"`);
      return client;
    }
  };
}

function withSearchPath(connectionString, schema) {
  const url = new URL(connectionString);
  url.searchParams.set("options", `-csearch_path=${schema}`);
  return url.toString();
}

function withApplicationName(connectionString, applicationName) {
  const url = new URL(connectionString);
  url.searchParams.set("application_name", applicationName);
  return url.toString();
}
