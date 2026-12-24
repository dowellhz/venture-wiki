"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createWikiJobCleanupStore } = require("../storage/jobs/wiki-job-cleanup-store.js");

test("wiki job cleanup store owns cleanup SQL and returns normalized previews", async () => {
  const calls = [];
  const store = createWikiJobCleanupStore({
    query: async (sql, params) => {
      calls.push({ sql, params });
      if (calls.length === 1) return { rows: [{ jobs: 2 }] };
      if (calls.length === 2) return { rows: [{ jobs: 1 }] };
      return { rows: [{ jobs: 3, result_bytes: "42" }] };
    }
  });
  const options = { nowMs: 100000, maxAgeMs: 1000, staleRunningMs: 500, maxCompleted: 5, heavyResultMaxAgeMs: 2000, heavyResultMaxCompleted: 2 };

  const preview = await store.readCleanupPreview(options);
  const heavy = await store.readHeavyResultPreview(options);

  assert.equal(preview.terminal.jobs, 2);
  assert.equal(preview.staleRunning.jobs, 1);
  assert.equal(heavy.result_bytes, "42");
  assert.match(calls[0].sql, /terminal_jobs/);
  assert.deepEqual(calls[0].params, [new Date(99000).toISOString(), 5, 20, new Date(100000 - 30 * 86400000).toISOString(), new Date(100000).toISOString(), true]);
  assert.match(calls[0].sql, /protected_industry_failure/);
  assert.match(calls[0].sql, /job_type <> 'wiki-lint-remediation'/);
  assert.match(calls[0].sql, /chain\.value->>'headJobId'=wiki_jobs\.id/);
});

test("heavy result trimming is fenced by the selected terminal version", async () => {
  const calls = [];
  const store = createWikiJobCleanupStore({ query: async (sql, params) => {
    calls.push({ sql, params });
    return { rows: [] };
  } });

  assert.deepEqual(await store.trimHeavyResults({
    nowMs: Date.parse("2026-09-30T00:00:00.000Z"),
    heavyResultMaxAgeMs: 1000,
    heavyResultMaxCompleted: 1
  }), []);

  assert.match(calls[0].sql, /SELECT id, version, status, result/);
  assert.match(calls[0].sql, /wiki_jobs\.version = target\.version/);
  assert.match(calls[0].sql, /wiki_jobs\.status = target\.status/);
  assert.match(calls[0].sql, /wiki_jobs\.status IN \('completed', 'failed', 'cancelled'\)/);
  assert.match(calls[0].sql, /version = wiki_jobs\.version \+ 1/);
  assert.match(calls[0].sql, /jsonb_build_object\('version', wiki_jobs\.version \+ 1\)/);
  assert.match(calls[0].sql, /job_type = 'us-company-radar-processing'/);
  assert.match(calls[0].sql, /payload->>'resultPersistence' = 'summary'/);
});

test("wiki job cleanup store finds distinct prospectus artifact references", async () => {
  const store = createWikiJobCleanupStore({
    query: async () => ({
      rows: [{
        checkpoint: {
          prospectusWorkflow: {
            artifactsByStage: {
              parse: { kind: "prospectus-workflow-artifact", path: "/data/parse.json" },
              analysis: { kind: "prospectus-workflow-artifact", path: "/data/analysis.json" }
            }
          }
        },
        result: {
          retained: { kind: "prospectus-workflow-artifact", path: "/data/analysis.json" }
        },
        data: { unrelated: { kind: "other", path: "/data/ignore.json" } }
      }]
    })
  });

  assert.deepEqual(
    (await store.readProspectusWorkflowArtifactReferences()).sort(),
    ["/data/analysis.json", "/data/parse.json"]
  );
});
