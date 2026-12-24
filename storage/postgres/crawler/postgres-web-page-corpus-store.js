"use strict";
const { createPostgresCrawlerDomainHealthStore } = require("./postgres-crawler-domain-health-store.js");

const { canonicalizeSearchResultUrl } = require("../../../shared/search-result-url.js");

function createPostgresWebPageCorpusStore({
  query,
  ensureSchema = async () => true,
  now = () => new Date()
} = {}) {
  async function upsertPage(page = {}, { ttlMs = 24 * 60 * 60 * 1000 } = {}) {
    if (typeof query !== "function") return null;
    const canonicalUrl = canonicalizeSearchResultUrl(page.canonicalUrl || page.url);
    if (!canonicalUrl) return null;
    await ensureSchema();
    const fetchedAt = dateOrNow(page.fetchedAt, now);
    const expiresAt = ttlMs > 0 ? new Date(fetchedAt.getTime() + ttlMs) : null;
    const quality = page.quality || {};
    const result = await query(
      `INSERT INTO wiki_web_page_corpus (
         canonical_url, url, title, content_text, content_markdown,
         content_hash, extraction_engine, quality_verdict, quality_score,
         quality_signals, ai_audit, published_at, fetched_at, expires_at,
         last_accessed_at, access_count
       ) VALUES (
         $1, $2, $3, $4, $5, $6, $7, $8, $9,
         $10::jsonb, $11::jsonb, $12, $13, $14, now(), 0
       )
       ON CONFLICT (canonical_url) DO UPDATE SET
         url = EXCLUDED.url,
         title = EXCLUDED.title,
         content_text = EXCLUDED.content_text,
         content_markdown = EXCLUDED.content_markdown,
         content_hash = EXCLUDED.content_hash,
         extraction_engine = EXCLUDED.extraction_engine,
         quality_verdict = EXCLUDED.quality_verdict,
         quality_score = EXCLUDED.quality_score,
         quality_signals = EXCLUDED.quality_signals,
         ai_audit = EXCLUDED.ai_audit,
         published_at = EXCLUDED.published_at,
         fetched_at = EXCLUDED.fetched_at,
         expires_at = EXCLUDED.expires_at,
         frontier_status = CASE WHEN wiki_web_page_corpus.frontier_status = 'leased' THEN 'leased' ELSE 'fetched' END,
         next_retry_at = NULL,
         last_error = '',
         lease_id = wiki_web_page_corpus.lease_id,
         lease_expires_at = wiki_web_page_corpus.lease_expires_at,
         updated_at = now()
       RETURNING canonical_url, url, title, content_text, content_markdown,
                 content_hash, extraction_engine, quality_verdict, quality_score,
                 quality_signals, ai_audit, published_at, fetched_at, expires_at`,
      [
        canonicalUrl,
        page.url || canonicalUrl,
        page.title || "",
        page.text || "",
        page.rawMarkdown || page.text || "",
        page.contentHash || "",
        page.extractionEngine || "",
        normalizeVerdict(quality.verdict),
        Number.isFinite(Number(quality.score)) ? Math.round(Number(quality.score)) : 0,
        JSON.stringify(Array.isArray(quality.signals) ? quality.signals : []),
        JSON.stringify(page.aiAudit && typeof page.aiAudit === "object" ? page.aiAudit : {}),
        page.publishedAt || "",
        fetchedAt,
        expiresAt
      ]
    );
    return result?.rows?.[0] ? mapRow(result.rows[0]) : null;
  }

  async function searchPages(searchText, { limit = 10 } = {}) {
    if (typeof query !== "function" || !String(searchText || "").trim()) return [];
    await ensureSchema();
    const result = await query(
      `SELECT canonical_url, url, title, content_text, content_markdown,
              content_hash, extraction_engine, quality_verdict, quality_score,
              quality_signals, ai_audit, published_at, fetched_at, expires_at
         FROM wiki_web_page_corpus
        WHERE quality_verdict <> 'bad'
          AND frontier_status = 'fetched'
          AND (content_text <> '' OR content_markdown <> '')
          AND (expires_at IS NULL OR expires_at > now())
          AND (
            search_vector @@ websearch_to_tsquery('simple', $1)
            OR title ILIKE '%' || $1 || '%'
            OR content_text ILIKE '%' || $1 || '%'
          )
        ORDER BY
          ts_rank_cd(search_vector, websearch_to_tsquery('simple', $1)) DESC,
          fetched_at DESC
        LIMIT $2`,
      [String(searchText).trim(), clampLimit(limit)]
    );
    return (result?.rows || []).map(mapRow);
  }

  async function upsertFrontierCandidates(candidates = []) {
    if (typeof query !== "function") return [];
    await ensureSchema();
    const saved = [];
    for (const candidate of candidates || []) {
      const canonicalUrl = canonicalizeSearchResultUrl(candidate.canonicalUrl || candidate.url);
      if (!canonicalUrl) continue;
      const result = await query(`
        INSERT INTO wiki_web_page_corpus (
          canonical_url, url, title, frontier_status, candidate_priority,
          origin_task, origin_query, origin_intent, search_rank, max_attempts,
          discovered_at, updated_at, fetched_at, last_accessed_at
        ) VALUES ($1, $2, $3, 'pending', $4, $5, $6, $7, $8, $9, $10, $10, $10, $10)
        ON CONFLICT (canonical_url) DO UPDATE SET
          title = CASE WHEN wiki_web_page_corpus.title = '' THEN EXCLUDED.title ELSE wiki_web_page_corpus.title END,
          candidate_priority = GREATEST(wiki_web_page_corpus.candidate_priority, EXCLUDED.candidate_priority),
          origin_task = CASE WHEN wiki_web_page_corpus.origin_task = '' THEN EXCLUDED.origin_task ELSE wiki_web_page_corpus.origin_task END,
          origin_query = CASE WHEN wiki_web_page_corpus.origin_query = '' THEN EXCLUDED.origin_query ELSE wiki_web_page_corpus.origin_query END,
          origin_intent = CASE WHEN wiki_web_page_corpus.origin_intent = '' THEN EXCLUDED.origin_intent ELSE wiki_web_page_corpus.origin_intent END,
          search_rank = CASE WHEN wiki_web_page_corpus.search_rank = 0 THEN EXCLUDED.search_rank ELSE LEAST(wiki_web_page_corpus.search_rank, EXCLUDED.search_rank) END,
          updated_at = EXCLUDED.updated_at
        RETURNING *
      `, [
        canonicalUrl,
        candidate.url || canonicalUrl,
        candidate.title || "",
        Math.max(0, Number(candidate.priority || 0)),
        candidate.originTask || "",
        candidate.query || "",
        candidate.intent || "",
        Math.max(0, Number(candidate.rank || 0)),
        Math.max(1, Number(candidate.maxAttempts || 3)),
        dateOrNow(candidate.discoveredAt, now)
      ]);
      if (result?.rows?.[0]) saved.push(mapRow(result.rows[0]));
    }
    return saved;
  }

  async function claimFrontierCandidates({ leaseId = "", limit = 10, leaseMs = 5 * 60 * 1000 } = {}) {
    if (typeof query !== "function" || !leaseId) return [];
    await ensureSchema();
    const result = await query(`
      WITH exhausted AS (
        UPDATE wiki_web_page_corpus
        SET frontier_status = 'exhausted',
            next_retry_at = NULL,
            last_error = CASE
              WHEN last_error = '' THEN 'frontier_attempts_exhausted'
              ELSE last_error
            END,
            lease_id = '',
            lease_expires_at = NULL,
            updated_at = now()
        WHERE frontier_status IN ('pending', 'retryable', 'leased')
          AND attempt_count >= max_attempts
          AND (frontier_status <> 'leased' OR lease_expires_at <= now())
        RETURNING canonical_url
      ), claimable AS (
        SELECT canonical_url
        FROM wiki_web_page_corpus
        WHERE attempt_count < max_attempts
          AND (
            (
              frontier_status IN ('pending', 'retryable')
              AND (next_retry_at IS NULL OR next_retry_at <= now())
            ) OR (
              frontier_status = 'leased'
              AND lease_expires_at <= now()
            )
          )
        ORDER BY candidate_priority DESC, discovered_at, canonical_url
        FOR UPDATE SKIP LOCKED
        LIMIT $1
      )
      UPDATE wiki_web_page_corpus page
      SET frontier_status = 'leased',
          lease_id = $2,
          lease_expires_at = now() + ($3::bigint * interval '1 millisecond'),
          attempt_count = page.attempt_count + 1,
          updated_at = now()
      FROM claimable
      WHERE page.canonical_url = claimable.canonical_url
      RETURNING page.*
    `, [clampLimit(limit), leaseId, Math.max(1000, Number(leaseMs || 0))]);
    return (result?.rows || []).map(mapRow);
  }

  async function completeFrontierCandidate({ canonicalUrl = "", leaseId = "", error = "", retryAt = "", deferred = false } = {}) {
    const url = canonicalizeSearchResultUrl(canonicalUrl);
    if (!url || !leaseId) return null;
    const result = await query(`
      UPDATE wiki_web_page_corpus
      SET frontier_status = CASE
            WHEN $5 THEN 'retryable'
            WHEN $3 = '' THEN 'fetched'
            WHEN attempt_count >= max_attempts THEN 'exhausted'
            ELSE 'retryable'
          END,
          attempt_count = GREATEST(0, attempt_count - CASE WHEN $5 THEN 1 ELSE 0 END),
          last_error = $3,
          next_retry_at = CASE
            WHEN NOT $5 AND ($3 = '' OR attempt_count >= max_attempts) THEN NULL
            ELSE $4::timestamptz
          END,
          lease_id = '',
          lease_expires_at = NULL,
          updated_at = now()
      WHERE canonical_url = $1
        AND lease_id = $2 AND lease_expires_at > now()
      RETURNING *
    `, [url, leaseId, String(error || "").slice(0, 2000), retryAt || null, Boolean(deferred)]);
    return result?.rows?.[0] ? mapRow(result.rows[0]) : null;
  }

  async function releaseFrontierCandidate({ canonicalUrl = "", leaseId = "", error = "", retryAt = "" } = {}) {
    return completeFrontierCandidate({ canonicalUrl, leaseId, error: error || "frontier_job_enqueue_failed", retryAt });
  }

  return {
    ...createPostgresCrawlerDomainHealthStore({ query }),
    claimFrontierCandidates,
    completeFrontierCandidate,
    isFrontierLeaseCurrent: (options) => isFrontierLeaseCurrent({ query, ensureSchema }, options),
    readPageByUrl: (url, options) => readPageByUrl({ query, ensureSchema }, url, options),
    releaseFrontierCandidate,
    searchPages,
    upsertFrontierCandidates,
    upsertPage
  };
}

async function readPageByUrl({ query, ensureSchema }, url, { includeExpired = false } = {}) {
  if (typeof query !== "function") return null;
  const canonicalUrl = canonicalizeSearchResultUrl(url);
  if (!canonicalUrl) return null;
  await ensureSchema();
  const result = await query(
    `SELECT canonical_url, url, title, content_text, content_markdown,
            content_hash, extraction_engine, quality_verdict, quality_score,
            quality_signals, ai_audit, published_at, fetched_at, expires_at
       FROM wiki_web_page_corpus
      WHERE canonical_url = $1
        AND (content_text <> '' OR content_markdown <> '')
        AND ($2::boolean OR expires_at IS NULL OR expires_at > now())
      LIMIT 1`,
    [canonicalUrl, includeExpired]
  );
  const row = result?.rows?.[0];
  if (!row) return null;
  await query(
    `UPDATE wiki_web_page_corpus
        SET last_accessed_at = now(), access_count = access_count + 1
      WHERE canonical_url = $1`,
    [canonicalUrl]
  ).catch(() => {});
  return mapRow(row);
}

async function isFrontierLeaseCurrent({ query, ensureSchema }, { canonicalUrl = "", leaseId = "" } = {}) {
  if (typeof query !== "function") return false;
  const url = canonicalizeSearchResultUrl(canonicalUrl);
  if (!url || !leaseId) return false;
  await ensureSchema();
  const result = await query(`
    SELECT 1
    FROM wiki_web_page_corpus
    WHERE canonical_url = $1
      AND frontier_status = 'leased'
      AND lease_id = $2
      AND lease_expires_at > now()
    LIMIT 1
  `, [url, leaseId]);
  return Boolean(result?.rows?.[0]);
}

function mapRow(row = {}) {
  return {
    canonicalUrl: row.canonical_url || "",
    url: row.url || row.canonical_url || "",
    title: row.title || "",
    text: row.content_text || "",
    rawMarkdown: row.content_markdown || row.content_text || "",
    contentHash: row.content_hash || "",
    extractionEngine: row.extraction_engine || "",
    quality: {
      verdict: normalizeVerdict(row.quality_verdict),
      score: Number(row.quality_score || 0),
      signals: arrayValue(row.quality_signals)
    },
    aiAudit: objectValue(row.ai_audit),
    publishedAt: row.published_at || "",
    fetchedAt: toIso(row.fetched_at),
    expiresAt: toIso(row.expires_at),
    frontier: {
      status: row.frontier_status || "fetched",
      priority: Number(row.candidate_priority || 0),
      originTask: row.origin_task || "",
      query: row.origin_query || "",
      intent: row.origin_intent || "",
      rank: Number(row.search_rank || 0),
      attemptCount: Number(row.attempt_count || 0),
      maxAttempts: Number(row.max_attempts || 3),
      nextRetryAt: toIso(row.next_retry_at),
      lastError: row.last_error || "",
      leaseId: row.lease_id || "",
      leaseExpiresAt: toIso(row.lease_expires_at),
      discoveredAt: toIso(row.discovered_at),
      updatedAt: toIso(row.updated_at)
    },
    fullText: true
  };
}

function arrayValue(value) {
  if (Array.isArray(value)) return value;
  try {
    const parsed = JSON.parse(String(value || "[]"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function objectValue(value) {
  if (value && typeof value === "object" && !Array.isArray(value)) return value;
  try {
    const parsed = JSON.parse(String(value || "{}"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function normalizeVerdict(value) {
  return ["good", "suspicious", "bad"].includes(String(value || "")) ? String(value) : "good";
}

function dateOrNow(value, now) {
  const parsed = new Date(value || now());
  return Number.isFinite(parsed.getTime()) ? parsed : new Date();
}

function toIso(value) {
  if (!value) return "";
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : "";
}

function clampLimit(value) {
  const parsed = Math.floor(Number(value));
  return Number.isFinite(parsed) ? Math.max(1, Math.min(50, parsed)) : 10;
}

module.exports = { createPostgresWebPageCorpusStore, mapRow };
