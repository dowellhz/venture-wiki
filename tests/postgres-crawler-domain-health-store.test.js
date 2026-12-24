"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresCrawlerDomainHealthStore } = require("../storage/postgres/crawler/postgres-crawler-domain-health-store.js");

test("domain fetch admission checks cooldown and ownership and keeps bounded source-cost counters", async () => {
  const calls = [];
  const store = createPostgresCrawlerDomainHealthStore({ query: async (sql, params) => {
    calls.push({ sql, params }); return { rows: [{ hostname: "host.test" }] };
  } });
  assert.equal(await store.claimDomainFetch({ hostname: "host.test", leaseId: "owner" }), true);
  assert.match(calls[0].sql, /cooldown_until <= now\(\)/);
  assert.match(calls[0].sql, /lease_expires_at <= now\(\)/);
  await store.completeDomainFetch({ hostname: "host.test", leaseId: "owner", usable: false, httpStatus: 429, elapsedMs: 123 });
  assert.match(calls[1].sql, /lease_id = \$2 AND lease_expires_at > now\(\)/);
  assert.match(calls[1].sql, /WHEN \$6 = 429 THEN now\(\) \+ interval '30 minutes'/);
  assert.match(calls[1].sql, /WHEN \$6 IN \(401, 403, 405, 419, 451, 999\) THEN now\(\) \+ interval '15 minutes'/);
  assert.equal(calls[1].params[4], 123);
  await store.readDomainHealth({ limit: 10000 });
  assert.equal(calls[2].params[0], 200);
});
