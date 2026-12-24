"use strict";
const assert = require("node:assert/strict");
const { createPatchInputBinding } = require("../../quality/wiki-lint-patch-input-binding.js");
const { createWikiLintRemediationTargetApplyService } = require("../../quality/wiki-lint-remediation-target-apply-service.js");
const { upsertSourceWithClient } = require("../../storage/postgres/postgres-source-record-access.js");
const { createPostgresLintSourceWriter, sourceWithoutLintProjection } = require("../../storage/postgres/postgres-lint-source-writer.js");
const { createPostgresLintStore } = require("../../storage/postgres/postgres-lint-store.js");
const { createPostgresLintEntryWriter } = require("../../storage/postgres/postgres-lint-entry-writer.js");
const { createLocalWikiLintStateAdapter } = require("../../storage/local/wiki-lint-state-adapter.js");
const { createPostgresLintApplyTargetWriter } = require("../../storage/postgres/postgres-lint-apply-target-writer.js");
const { upsertEntryWithClient } = require("../../storage/postgres/postgres-entry-write-store.js");
async function verifyLintRepairWrites({ query, withClient, options }) {
  const entry = { id: "lint-repair-entry", type: "公司", status: "已发布", summary: "original", sourceIds: [] };
  await query("INSERT INTO wiki_entries (id,data) VALUES ($1,$2::jsonb)", [entry.id, JSON.stringify(entry)]);
  const revision = Number((await query("SELECT revision FROM wiki_entries WHERE id=$1", [entry.id])).rows[0].revision);
  const writer = createPostgresLintApplyTargetWriter({ withClient, prepareEntryForStorage: async value => ({ entry: value }),
    upsertEntryWithClient: (tx, value) => upsertEntryWithClient(tx, value, options),
    upsertSourceWithClient: (tx, value) => upsertSourceWithClient(tx, value, options),
    replaceLintStateWithClient: async () => assert.fail("repair without lint snapshot must not replace findings") });
  const save = summary => writer.commitLintApplyTarget({ finding: { targetType: "entry", targetId: entry.id },
    expectedRevision: revision, state: { entries: [{ ...entry, summary }] } });
  const results = await Promise.all([save("first"), save("second")]);
  assert.equal(results.filter(result => result.ok).length, 1);
  assert.equal(results.filter(result => result.code === "LINT_REPAIR_INPUT_CONFLICT").length, 1);
  const current = (await query("SELECT revision,data FROM wiki_entries WHERE id=$1", [entry.id])).rows[0];
  assert.equal(Number(current.revision), revision + 1);
  assert.ok(["first", "second"].includes(current.data.summary));
  const expectedFinding = { id: "lint_fact_audit_manual", targetType: "entry", targetId: entry.id, status: "awaiting_review", detail: { patch: "original" } };
  await query("INSERT INTO wiki_lint_findings (id,status,data) VALUES ($1,$2,$3::jsonb)", [expectedFinding.id, expectedFinding.status, JSON.stringify(expectedFinding)]);
  const manual = {
    finding: expectedFinding, expectedFinding, expectedRevision: Number(current.revision), entryChanged: true,
    state: { entries: [{ ...entry, summary: "manual patch" }] },
    remediationOutcome: { finding: { ...expectedFinding, status: "open", updatedAt: new Date().toISOString() },
      execution: { id: "manual-execution", findingId: expectedFinding.id, targetId: entry.id, category: "cross_page_contradiction",
        status: "succeeded", startedAt: new Date().toISOString(), finishedAt: new Date().toISOString() } }
  };
  await query("UPDATE wiki_lint_findings SET data=jsonb_set(data,'{detail,patch}','\"changed\"'::jsonb) WHERE id=$1", [expectedFinding.id]);
  assert.equal((await writer.commitLintApplyTarget(manual)).code, "LINT_REPAIR_FINDING_CONFLICT");
  assert.deepEqual((await query("SELECT data FROM wiki_entries WHERE id=$1", [entry.id])).rows[0].data, current.data);
  await query("UPDATE wiki_lint_findings SET data=$2::jsonb WHERE id=$1", [expectedFinding.id, JSON.stringify(expectedFinding)]);
  await query("INSERT INTO wiki_lint_executions (id,data) VALUES ('manual-execution','{}'::jsonb)");
  assert.equal((await writer.commitLintApplyTarget(manual)).code, "LINT_REPAIR_FINDING_CONFLICT");
  assert.deepEqual((await query("SELECT data FROM wiki_entries WHERE id=$1", [entry.id])).rows[0].data, current.data);
  assert.deepEqual((await query("SELECT data FROM wiki_lint_findings WHERE id=$1", [expectedFinding.id])).rows[0].data, expectedFinding);
  await query("DELETE FROM wiki_lint_executions WHERE id='manual-execution'");
  assert.equal((await writer.commitLintApplyTarget(manual)).ok, true);
  assert.equal((await query("SELECT data FROM wiki_entries WHERE id=$1", [entry.id])).rows[0].data.summary, "manual patch");
  assert.equal((await query("SELECT data FROM wiki_lint_findings WHERE id=$1", [expectedFinding.id])).rows[0].data.status, "open");
  assert.equal((await query("SELECT id FROM wiki_lint_executions WHERE id='manual-execution'")).rowCount, 1);
  assert.equal((await writer.commitLintApplyTarget(manual)).ok, false);
  const scans = createPostgresLintStore({ query, getPool: async () => ({ query }), ensureSchema: async () => {},
    readAppStateValues: async () => ({}) });
  const scanned = await scans.readLintScanState({ entryIds: [entry.id] });
  const scannedRevision = scanned.entries[0].entryRevision;
  assert.equal(scannedRevision, Number(current.revision) + 1);
  scanned.entries[0].summary = "stale worker repair";
  await withClient(tx => upsertEntryWithClient(tx, { ...entry, summary: "concurrent user edit" }, options));
  let metadataWrites = 0;
  const adapter = createLocalWikiLintStateAdapter({ requireTargetedRunPersistence: true,
    writeEntryRecord: createPostgresLintEntryWriter(writer), writeLintState: async () => { metadataWrites++; },
    writeState: async () => assert.fail("worker must not fall back to whole-state writes") });
  const persistOptions = { entityChanged: true, changedTargets: [{ targetType: "entry", targetId: entry.id }] };
  await assert.rejects(adapter.persistLintRunState(scanned, persistOptions), { code: "LINT_REPAIR_INPUT_CONFLICT" });
  assert.equal(metadataWrites, 0);
  assert.equal(scanned.entries[0].entryRevision, scannedRevision);
  assert.equal((await query("SELECT data FROM wiki_entries WHERE id=$1", [entry.id])).rows[0].data.summary, "concurrent user edit");
  const refreshed = await scans.readLintScanState({ entryIds: [entry.id] });
  refreshed.entries[0].summary = "fresh worker repair";
  await adapter.persistLintRunState(refreshed, persistOptions);
  assert.equal(metadataWrites, 1);
  assert.equal(refreshed.entries[0].entryRevision, scannedRevision + 2);
  assert.equal((await query("SELECT data FROM wiki_entries WHERE id=$1", [entry.id])).rows[0].data.summary, "fresh worker repair");
  await query("DELETE FROM wiki_entries WHERE id=$1", [entry.id]);
  await assert.rejects(adapter.persistLintRunState(refreshed, persistOptions), { code: "LINT_REPAIR_INPUT_CONFLICT" });
  assert.equal(metadataWrites, 1);
  assert.equal((await save("late")).code, "LINT_REPAIR_INPUT_CONFLICT");
  assert.equal((await query("SELECT id FROM wiki_entries WHERE id=$1", [entry.id])).rowCount, 0);
  const source = { id: "lint-version-source", parsedText: "完整证据".repeat(15000), status: "original",
    extraEvidence: { provenance: "preserve" }, publicPages: Array.from({ length: 8 }, (_, i) => ({ url: `https://example.test/${i}`, rawText: "page".repeat(3000) })) };
  await withClient(tx => upsertSourceWithClient(tx, source, options));
  const sourceState = await scans.readLintScanState();
  const staleSource = sourceState.sources.find(item => item.id === source.id);
  assert.deepEqual(sourceWithoutLintProjection(staleSource), source);
  // A legacy writer may change JSON without refreshing content_hash: compare the actual locked data.
  await query("UPDATE wiki_sources_core SET data=jsonb_set(data,'{status}','\"new fetch\"'::jsonb) WHERE id=$1", [source.id]);
  const writeSource = createPostgresLintSourceWriter(writer);
  staleSource.status = "stale repair";
  await assert.rejects(writeSource(staleSource), { code: "LINT_SOURCE_INPUT_CONFLICT" });
  const freshSource = (await scans.readLintScanState()).sources.find(item => item.id === source.id);
  const alternatives = ["first", "second"].map(status => ({ ...structuredClone(freshSource), status }));
  const outcomes = await Promise.allSettled(alternatives.map(writeSource));
  assert.equal(outcomes.filter(result => result.status === "fulfilled").length, 1);
  assert.equal(outcomes.filter(result => result.status === "rejected" && result.reason.code === "LINT_SOURCE_INPUT_CONFLICT").length, 1);
  const savedSource = (await query("SELECT data FROM wiki_sources_core WHERE id=$1", [source.id])).rows[0].data;
  assert.ok(["first", "second"].includes(savedSource.status));
  assert.deepEqual({ ...savedSource, status: "original" }, source);
  assert.equal(savedSource.lintSourceVersion, undefined);
  await query("DELETE FROM wiki_sources_core WHERE id=$1", [source.id]);
  await assert.rejects(writeSource(freshSource), { code: "LINT_SOURCE_INPUT_CONFLICT" });
  assert.equal((await query("SELECT id FROM wiki_sources_core WHERE id=$1", [source.id])).rowCount, 0);
  await verifyPatchSourceDependency({ query, withClient, options, scans, writer });
}
async function verifyPatchSourceDependency({ query, withClient, options, scans, writer }) {
  const source = { id: "patch-evidence", parsedText: "original source" };
  const entry = { id: "patch-dependent-entry", summary: "original body", sourceIds: [source.id] };
  await withClient(tx => upsertSourceWithClient(tx, source, options));
  await withClient(tx => upsertEntryWithClient(tx, entry, options));
  const state = await scans.readLintScanState({ entryIds: [entry.id] });
  const patch = { targetId: entry.id, targetType: "entry", inputBinding: createPatchInputBinding(state.entries[0], {}, state.sources),
    operations: [{ op: "set", path: "summary", after: "AI repair" }] };
  let writes = 0;
  const apply = createWikiLintRemediationTargetApplyService({ readLintApplyTarget: async () => structuredClone(state),
    writeLintApplyTarget: async command => {
      writes++;
      await query("UPDATE wiki_sources_core SET data=jsonb_set(data,'{parsedText}','\"new source\"'::jsonb) WHERE id=$1", [source.id]);
      return writer.commitLintApplyTarget(command);
    } });
  const result = await apply(patch, { state });
  assert.equal(writes, 1, "application source validation passed before the concurrent source update");
  assert.equal(result.code, "LINT_SOURCE_INPUT_CONFLICT");
  assert.equal((await query("SELECT data FROM wiki_entries WHERE id=$1", [entry.id])).rows[0].data.summary, "original body");
  assert.equal(state.entries[0].summary, "original body");
  const fresh = await scans.readLintScanState({ entryIds: [entry.id] });
  const dependencies = createPatchInputBinding(fresh.entries[0], {}, fresh.sources).sourceVersions;
  const command = { finding: { targetType: "entry", targetId: entry.id }, expectedRevision: fresh.entries[0].entryRevision,
    expectedSourceVersions: dependencies, state: { entries: [{ ...fresh.entries[0], summary: "fresh AI repair" }] } };
  assert.equal((await writer.commitLintApplyTarget(command)).ok, true);
  const currentRevision = Number((await query("SELECT revision FROM wiki_entries WHERE id=$1", [entry.id])).rows[0].revision);
  await query("DELETE FROM wiki_sources_core WHERE id=$1", [source.id]);
  assert.equal((await writer.commitLintApplyTarget({ ...command, expectedRevision: currentRevision })).code, "LINT_SOURCE_INPUT_CONFLICT");
  assert.equal((await query("SELECT data FROM wiki_entries WHERE id=$1", [entry.id])).rows[0].data.summary, "fresh AI repair");
}
module.exports = { verifyLintRepairWrites };
