"use strict";

const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const path = require("node:path");
const test = require("node:test");
const { createPostgresUsCompanyRadarStore } = require("../storage/postgres/postgres-us-company-radar-store.js");
const { createUsCompanyCandidateCommandService } = require("../us-company/candidate-command-service.js");
const { createUsCompanyCandidateRepository } = require("../us-company/candidate-repository.js");
const { createUsCompanyEvidenceArchiveService } = require("../us-company/evidence-archive-service.js");
const { mergeCandidateSnapshot } = require("../us-company/candidate-snapshot-merge-service.js");

const databaseUrl = String(process.env.POSTGRES_MIGRATION_TEST_DATABASE_URL || "");
const required = process.env.POSTGRES_MIGRATION_TEST_REQUIRED === "1";

test("overseas evidence archive reaches window-excluded candidates and fences concurrent writes", {
  skip: !databaseUrl && !required
}, async () => {
  assert.ok(databaseUrl, "Isolated PostgreSQL test URL is required");
  const { Client } = require("pg");
  const client = new Client({ connectionString: databaseUrl });
  const schema = `evidence_archive_test_${process.pid}_${Date.now()}`;
  await client.connect();
  try {
    await client.query(`CREATE SCHEMA "${schema}"`);
    await client.query(`SET search_path TO "${schema}"`);
    for (const file of ["sql/postgres-us-company.sql", "sql/migrations/202608120001_us_company_candidate_revision.sql"]) {
      await client.query(await readFile(path.join(__dirname, "..", file), "utf8"));
    }
    const query = client.query.bind(client);
    const store = createPostgresUsCompanyRadarStore({ query, withClient: run => run(client), dateOrNull: value => value || null });
    const config = { enabled: "1", maxCandidates: "80", autoArchiveInsufficientEvidenceEnabled: "1" };
    const now = "2026-11-25T09:00:00.000Z";
    const recent = Array.from({ length: 80 }, (_, index) => ({
      id: `recent-${index}`, nameEn: `Recent company ${index}`, status: "published_new",
      sourceUrl: `https://example.test/recent-${index}`, updatedAt: "2026-11-24T00:00:00.000Z"
    }));
    const held = {
      status: "evidence_pending", firstSeenAt: "2026-10-01T00:00:00.000Z",
      evidenceRetryExhaustedAt: "2026-10-19T00:00:00.000Z", updatedAt: "2026-10-20T00:00:00.000Z",
      sourceText: "retained financing evidence"
    };
    const historical = Array.from({ length: 27 }, (_, index) => ({
      ...held, id: `history-${index}`, nameEn: `Historical company ${index}`, sourceUrl: `https://example.test/history-${index}`
    }));
    await store.writeUsCompanyRadarState({ config, candidates: [
      ...recent, ...historical,
      { ...held, id: "race", nameEn: "Race Example", evidenceRetryExhaustedAt: "2026-10-18T00:00:00.000Z" },
      { ...held, id: "running", enrichmentStatus: "running" },
      { ...held, id: "publishing", ingestStatus: "running" },
      { ...held, id: "review", entityReviewStatus: "required" },
      { ...held, id: "new-evidence", evidenceRefresh: { sourceUrl: "https://example.test/new" } }
    ] });
    assert.equal(mergeCandidateSnapshot((await store.readUsCompanyRadarState()).candidates, [], 80)
      .some(row => row.id.startsWith("history-")), false);
    const { candidates } = await store.readUsCompanyEvidenceArchiveInput();
    assert.equal(candidates.some(row => Object.hasOwn(row, "sourceText")), false);

    const repository = createUsCompanyCandidateRepository({ candidateStore: store });
    const command = createUsCompanyCandidateCommandService({
      repository: {
        ...repository,
        save: async (candidate, options) => {
          if (candidate.id === "race") {
            await query(`UPDATE wiki_us_company_radar_candidates SET data=data || '{"enrichmentStatus":"running"}'::jsonb
              WHERE id='race'`);
          }
          return repository.save(candidate, options);
        }
      },
      now: () => now
    });
    const service = createUsCompanyEvidenceArchiveService({
      readInput: store.readUsCompanyEvidenceArchiveInput, executeCommand: command.execute,
      audit: { record: async () => {} }, now: () => Date.parse(now)
    });

    assert.deepEqual(await service.archiveExpiredEvidence(), { ok: true, archived: 24, skipped: 1 });
    assert.deepEqual(await service.archiveExpiredEvidence(), { ok: true, archived: 3, skipped: 0 });
    assert.deepEqual(await service.archiveExpiredEvidence(), { ok: true, archived: 0, skipped: 0 });
    for (const id of ["race", "running", "publishing", "review", "new-evidence"]) {
      assert.equal((await store.readUsCompanyRadarCandidate(id)).status, "evidence_pending");
    }

    const archived = await store.readUsCompanyRadarCandidate("history-0");
    assert.equal(archived.status, "archived_evidence_expired");
    assert.equal(archived.sourceText, held.sourceText);
    assert.equal(archived.workflowEvents.at(-1).type, "archive_expired_evidence");
    await store.writeUsCompanyRadarState({ config, candidates: [
      { ...historical[0], workflowRevision: archived.workflowRevision, updatedAt: "2026-11-26T00:00:00.000Z" }
    ] });
    assert.equal((await store.readUsCompanyRadarCandidate(archived.id)).status, "archived_evidence_expired");
  } finally {
    await client.query("RESET search_path");
    await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await client.end();
  }
});
