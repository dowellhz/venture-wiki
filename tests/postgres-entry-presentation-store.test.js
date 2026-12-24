"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createPostgresEntryPresentationStore
} = require("../storage/postgres/presentation/postgres-entry-presentation-store.js");

test("postgres presentation store uses versioned identity and maps metadata", async () => {
  const calls = [];
  const store = createPostgresEntryPresentationStore({
    query: async (sql, params) => {
      calls.push({ sql, params });
      return {
        rows: [{
          id: "a1", entry_id: "e1", content_revision: "c1", design_version: "d1",
          status: "ready", job_id: "j1", plan_path: "plan.json", pptx_path: "file.pptx",
          warnings: [], slide_count: 12, byte_size: 100, created_at: "2026-08-02T00:00:00Z",
          updated_at: "2026-08-02T00:00:00Z"
        }]
      };
    }
  });

  const record = await store.readEntryPresentation({ entryId: "e1", contentRevision: "c1", designVersion: "d1" });

  assert.match(calls[0].sql, /content_revision = \$2/);
  assert.deepEqual(calls[0].params, ["e1", "c1", "d1"]);
  assert.equal(record.slideCount, 12);
  assert.equal(record.pptxPath, "file.pptx");
});

test("postgres presentation scan only reads published markdown speed entries", async () => {
  let sql = "";
  const store = createPostgresEntryPresentationStore({
    query: async (value) => { sql = value; return { rows: [] }; }
  });

  await store.readEntryPresentationCandidates();

  assert.match(sql, /entry_type = '速递'/);
  assert.match(sql, /status = '已发布'/);
  assert.match(sql, /renderMode/);
});
