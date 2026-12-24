"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createPostgresWebPageCorpusStore
} = require("../storage/postgres/crawler/postgres-web-page-corpus-store.js");

test("web page corpus store upserts complete content by canonical URL", async () => {
  const calls = [];
  const query = async (sql, params) => {
    calls.push({ sql, params });
    if (/INSERT INTO wiki_web_page_corpus/.test(sql)) {
      return {
        rows: [{
          canonical_url: params[0],
          url: params[1],
          title: params[2],
          content_text: params[3],
          content_markdown: params[4],
          content_hash: params[5],
          extraction_engine: params[6],
          quality_verdict: params[7],
          quality_score: params[8],
          quality_signals: JSON.parse(params[9]),
          ai_audit: JSON.parse(params[10]),
          published_at: params[11],
          fetched_at: params[12],
          expires_at: params[13]
        }]
      };
    }
    return { rows: [] };
  };
  const store = createPostgresWebPageCorpusStore({
    query,
    ensureSchema: async () => true,
    now: () => new Date("2026-07-30T00:00:00Z")
  });
  const text = `${"完整正文。".repeat(3000)}末尾事实`;
  const saved = await store.upsertPage({
    url: "https://Example.com/report?utm_source=x#top",
    title: "Report",
    text,
    rawMarkdown: text,
    contentHash: "hash",
    extractionEngine: "readability",
    quality: { verdict: "good", score: 98, signals: [] },
    aiAudit: { available: true, valid: true }
  }, { ttlMs: 60000 });
  assert.equal(saved.canonicalUrl, "https://example.com/report");
  assert.equal(saved.text.endsWith("末尾事实"), true);
  assert.equal(calls.length, 1);
});

test("web page corpus search exposes global full-text reuse", async () => {
  const query = async (sql, params) => {
    assert.match(sql, /search_vector @@ websearch_to_tsquery/);
    assert.match(sql, /expires_at IS NULL OR expires_at > now\(\)/);
    assert.deepEqual(params, ["Acme funding", 5]);
    return { rows: [] };
  };
  const store = createPostgresWebPageCorpusStore({
    query,
    ensureSchema: async () => true
  });
  assert.deepEqual(await store.searchPages("Acme funding", { limit: 5 }), []);
});

test("web page corpus frontier stores placeholders and claims them with a lease", async () => {
  const calls = [];
  const query = async (sql, params) => {
    calls.push({ sql, params });
    if (/INSERT INTO wiki_web_page_corpus/.test(sql)) {
      return { rows: [{
        canonical_url: params[0],
        url: params[1],
        title: params[2],
        frontier_status: "pending",
        candidate_priority: params[3],
        origin_task: params[4],
        origin_query: params[5],
        origin_intent: params[6],
        search_rank: params[7],
        max_attempts: params[8],
        discovered_at: params[9]
      }] };
    }
    if (/claimable AS/.test(sql)) {
      return { rows: [{
        canonical_url: "https://example.com/report",
        url: "https://example.com/report",
        frontier_status: "leased",
        lease_id: params[1],
        attempt_count: 1,
        max_attempts: 3
      }] };
    }
    return { rows: [] };
  };
  const store = createPostgresWebPageCorpusStore({ query, ensureSchema: async () => true });
  const saved = await store.upsertFrontierCandidates([{
    url: "https://example.com/report?utm_source=x",
    title: "Report",
    priority: 120,
    originTask: "job_1",
    query: "Acme funding",
    intent: "融资",
    rank: 1,
    maxAttempts: 3,
    discoveredAt: "2026-08-01T00:00:00.000Z"
  }]);
  const claimed = await store.claimFrontierCandidates({ leaseId: "lease_1", limit: 5, leaseMs: 60000 });

  assert.equal(saved[0].canonicalUrl, "https://example.com/report");
  assert.equal(saved[0].frontier.status, "pending");
  assert.equal(claimed[0].frontier.leaseId, "lease_1");
  assert.match(calls[1].sql, /frontier_status = 'exhausted'/);
  assert.match(calls[1].sql, /attempt_count >= max_attempts/);
  assert.match(calls[1].sql, /attempt_count < max_attempts/);
  assert.match(calls[1].sql, /FOR UPDATE SKIP LOCKED/);
});

test("web page corpus read excludes placeholder rows", async () => {
  const store = createPostgresWebPageCorpusStore({
    query: async (sql) => {
      assert.match(sql, /content_text <> '' OR content_markdown <> ''/);
      return { rows: [] };
    },
    ensureSchema: async () => true
  });
  assert.equal(await store.readPageByUrl("https://example.com/pending"), null);
});

test("web page corpus validates the current unexpired frontier lease", async () => {
  const calls = [];
  const store = createPostgresWebPageCorpusStore({
    query: async (sql, params) => {
      calls.push({ sql, params });
      return { rows: params[1] === "lease_current" ? [{ exists: 1 }] : [] };
    },
    ensureSchema: async () => true
  });

  assert.equal(await store.isFrontierLeaseCurrent({
    canonicalUrl: "https://Example.com/report?utm_source=x",
    leaseId: "lease_current"
  }), true);
  assert.equal(await store.isFrontierLeaseCurrent({
    canonicalUrl: "https://example.com/report",
    leaseId: "lease_stale"
  }), false);
  assert.deepEqual(calls[0].params, ["https://example.com/report", "lease_current"]);
  assert.match(calls[0].sql, /frontier_status = 'leased'/);
  assert.match(calls[0].sql, /lease_expires_at > now\(\)/);
});
