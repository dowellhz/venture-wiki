"use strict";
const assert = require("node:assert/strict");
const { readFile, mkdtemp, mkdir, writeFile, rm } = require("node:fs/promises");
const os = require("node:os");
const { createSourceContentStore } = require("../../storage/source/source-content-store.js");
const { createEntryContentStore } = require("../../entry/entry-content-store.js");
const path = require("node:path");
const { createIndustrySectionRepairService } = require("../../entry/industry-section-repair-service.js");
const { createPostgresLintApplyTargetWriter } = require("../../storage/postgres/postgres-lint-apply-target-writer.js");
const { createPostgresLintEntryWriter } = require("../../storage/postgres/postgres-lint-entry-writer.js");
const { createPostgresLintSourceWriter } = require("../../storage/postgres/postgres-lint-source-writer.js");
const { createPostgresSourceStore, upsertSourceWithClient } = require("../../storage/postgres/postgres-source-record-access.js");
const { createPostgresEntryReadStore } = require("../../storage/postgres/postgres-entry-read-access.js");
const { upsertEntryWithClient } = require("../../storage/postgres/postgres-entry-write-store.js");
const { createPostgresIndustryReportStore, upsertIndustryReportWithClient } = require("../../storage/postgres/postgres-industry-report-store.js");
const { createPostgresEntryStoragePreparationService } = require("../../storage/postgres/postgres-entry-storage-preparation-service.js");
const { stableHash } = require("../../storage/postgres/postgres-wiki-utils.js");
const { templates } = require("../../shared/shared-config.js");

async function verifyIndustrySectionRepair({ pool, query }) {
  const schema = (await query("SELECT current_schema() AS name")).rows[0]?.name;
  if (!/^rag_recovery_check_\d+$/.test(schema || "")) throw new Error("industry repair verification requires an isolated schema");
  await query(await readFile(path.resolve(__dirname, "../../sql/migrations/202608040001_company_entry_revision.sql"), "utf8"));
  const dates = value => value ? new Date(value) : null;
  const options = { stableHash, dateOrNull: dates };
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "industry-repair-verification-"));
  try {
    const entryContentStore = createEntryContentStore({ dataDir });
    const sourceContentStore = createSourceContentStore({ dataDir });
    const reportStore = createPostgresIndustryReportStore({ query, entryContentStore });
    const prepare = createPostgresEntryStoragePreparationService({ industryReportStore: reportStore }).prepare;
    const commit = createPostgresLintApplyTargetWriter({
      withClient: async run => { const client = await pool.connect(); try { return await run(client); } finally { client.release(); } },
      prepareEntryForStorage: prepare, upsertEntryWithClient: (client, entry) => upsertEntryWithClient(client, entry, options),
      upsertSourceWithClient, upsertIndustryReportWithClient, ...options
    });
    const sources = createPostgresSourceStore({ query, ...options });
    const entries = createPostgresEntryReadStore({ query, entryContentStore, hydrateIndustryReportEntry: reportStore.hydrateIndustryReportEntry });
    const writeEntry = createPostgresLintEntryWriter(commit);
    const body = templates.行业.map(title => `## ${title}\n${`${title}的测试内容。`.repeat(30)}`).join("\r\n\r\n\r\n") + "\n\n## 参考来源\n[1] https://example.com/evidence [2] https://example.com/other\n";
    for (const mode of ["normal", "entry-conflict", "source-conflict", "deleted", "external", "external-source-conflict", "external-entry-failure", "concurrent"]) {
      const entryId = `industry-repair-${mode}`;
      const sourceId = `${entryId}-source`;
      const external = mode.startsWith("external");
      const ref = `objects/sources/${sourceId}/legacy.txt`;
      if (external) {
        await mkdir(path.dirname(path.join(dataDir, ref)), { recursive: true });
        await writeFile(path.join(dataDir, ref), body);
      }
      const source = { id: sourceId, parsedText: external ? "preview" : body, ...(external ? { parsedTextRef: ref, parsedTextTruncated: true } : {}) };
      let injected = false;
      let readers = 0;
      let release;
      const barrier = new Promise(resolve => { release = resolve; });
      await upsertSourceWithClient(pool, source, options);
      await upsertEntryWithClient(pool, { id: entryId, type: "行业", title: entryId, sourceIds: [sourceId], sections: {}, status: "已发布" }, options);
      const service = createIndustrySectionRepairService({
        readEntry: async id => {
          const entry = await entries.readEntryById(id);
          if (mode === "concurrent") { if (++readers === 8) release(); await barrier; }
          if (mode === "entry-conflict") await query("UPDATE wiki_entries SET data=jsonb_set(data,'{title}','\"edited\"'), revision=revision+1 WHERE id=$1", [id]);
          if (mode === "deleted") await query("DELETE FROM wiki_entries WHERE id=$1", [id]);
          return entry;
        },
        readSource: sources.readSourceById,
        sourceContentStore,
        writeSource: async source => {
          if (mode === "external-source-conflict") await query("UPDATE wiki_sources_core SET data=jsonb_set(data,'{note}','\"concurrent change\"') WHERE id=$1", [sourceId]);
          return createPostgresLintSourceWriter(commit)(source);
        },
        writeEntry: async (entry, context) => {
          if (mode === "external-entry-failure" && !injected) { injected = true; throw Object.assign(new Error("fixture interrupted after source adoption"), { code: "EIO" }); }
          if (mode === "source-conflict") await query("UPDATE wiki_sources_core SET data=jsonb_set(data,'{parsedText}','\"replacement\"') WHERE id=$1", [sourceId]);
          return writeEntry(entry, context);
        }
      });
      const command = { entryId, sourceId, apply: true };
      const result = mode === "concurrent" ? await Promise.all(Array.from({ length: 8 }, () => service.repair(command))) : await service.repair(command);
      if (mode === "concurrent") {
        assert.equal(result.filter(item => item.applied === true).length, 1);
        assert.equal(result.filter(item => item.code === "LINT_REPAIR_INPUT_CONFLICT").length, 7);
        const saved = await entries.readEntryById(entryId);
        assert.equal(saved.entryRevision, 1);
        assert.equal(saved.versions.length, 1);
      } else if (mode === "external-entry-failure") {
        assert.equal(result.code, "EIO");
        const savedSource = await sources.readSourceById(sourceId);
        assert.equal(savedSource.parsedTextRef, result.retainedSourceRef);
        assert.notEqual(savedSource.parsedTextRef, ref);
        assert.equal(await sourceContentStore.readContent(result.retainedSourceRef), body);
        assert.deepEqual((await entries.readEntryById(entryId)).sections, {});
        assert.equal((await service.repair(command)).applied, true);
        assert.deepEqual(await sources.readSourceById(sourceId), savedSource);
        assert.equal((await service.repair(command)).applied, false);
      } else if (mode === "external-source-conflict") {
        assert.equal(result.code, "LINT_SOURCE_INPUT_CONFLICT");
        assert.equal((await sources.readSourceById(sourceId)).parsedTextRef, ref);
        assert.equal(await sourceContentStore.readContent(result.retainedSourceRef), body);
        assert.deepEqual((await entries.readEntryById(entryId)).sections, {});
      } else if (mode === "normal" || mode === "external") {
        assert.equal(result.applied, true, result.error);
        assert.equal((await entries.readEntryById(entryId)).sections.行业定义.includes("测试内容"), true);
        assert.equal((await service.repair({ entryId, sourceId, apply: true })).applied, false);
      } else {
        assert.equal(result.ok, false);
        assert.equal(result.code, mode === "source-conflict" ? "LINT_SOURCE_INPUT_CONFLICT" : "LINT_REPAIR_INPUT_CONFLICT");
        const current = (await query("SELECT data FROM wiki_entries WHERE id=$1", [entryId])).rows[0]?.data;
        if (mode === "deleted") assert.equal(current, undefined);
        else { assert.deepEqual(current.sections, {}); if (mode === "entry-conflict") assert.equal(current.title, "edited"); }
      }
    }
  } finally { await rm(dataDir, { recursive: true, force: true }); }
}
module.exports = { verifyIndustrySectionRepair };
