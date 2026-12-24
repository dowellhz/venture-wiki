"use strict";
const { Result } = require("../../../shared/result.js");

function createPostgresCrawlerDomainHealthStore({ query }) {
  async function claimDomainFetch({ hostname, leaseId, leaseMs = 120000 }) {
    const result = await query(`
      INSERT INTO wiki_crawler_domain_health (hostname, lease_id, lease_expires_at)
      VALUES ($1, $2, now() + ($3::bigint * interval '1 millisecond'))
      ON CONFLICT (hostname) DO UPDATE SET lease_id = $2,
        lease_expires_at = now() + ($3::bigint * interval '1 millisecond')
      WHERE (wiki_crawler_domain_health.cooldown_until IS NULL OR wiki_crawler_domain_health.cooldown_until <= now())
        AND (wiki_crawler_domain_health.lease_expires_at IS NULL OR wiki_crawler_domain_health.lease_expires_at <= now())
      RETURNING hostname
    `, [hostname, leaseId, leaseMs]);
    return Boolean(result?.rows?.length);
  }
  async function completeDomainFetch({ hostname, leaseId, usable, rejected = false, elapsedMs = 0, httpStatus = 0, error = "" }) {
    const result = await query(`
      UPDATE wiki_crawler_domain_health SET
        attempts = attempts + 1, usable_pages = usable_pages + CASE WHEN $3 THEN 1 ELSE 0 END,
        rejected_pages = rejected_pages + CASE WHEN $4 THEN 1 ELSE 0 END,
        elapsed_ms = elapsed_ms + $5,
        consecutive_failures = CASE WHEN $3 THEN 0 ELSE consecutive_failures + 1 END,
        last_http_status = $6, last_error = $7,
        cooldown_until = CASE WHEN $6 = 429 THEN now() + interval '30 minutes'
          WHEN $6 IN (401, 403, 405, 419, 451, 999) THEN now() + interval '15 minutes'
          WHEN NOT $3 AND consecutive_failures >= 2 THEN now() + interval '15 minutes' ELSE NULL END,
        lease_id = '', lease_expires_at = NULL, updated_at = now()
      WHERE hostname = $1 AND lease_id = $2 AND lease_expires_at > now()
      RETURNING hostname
    `, [hostname, leaseId, Boolean(usable), Boolean(rejected), Math.max(0, Math.round(elapsedMs)), Number(httpStatus) || 0, String(error).slice(0, 300)]);
    return result?.rows?.length ? Result.ok() : Result.fail("Domain fetch lease lost", { conflict: true });
  }
  async function readDomainHealth({ limit = 50 } = {}) {
    const result = await query(`SELECT hostname, attempts, usable_pages, rejected_pages, elapsed_ms,
      consecutive_failures, last_http_status, last_error, cooldown_until, updated_at
      FROM wiki_crawler_domain_health ORDER BY updated_at DESC LIMIT $1`, [Math.max(1, Math.min(200, Number(limit) || 50))]);
    return result?.rows || [];
  }
  return { claimDomainFetch, completeDomainFetch, readDomainHealth };
}
module.exports = { createPostgresCrawlerDomainHealthStore };
