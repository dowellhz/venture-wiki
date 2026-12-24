"use strict";
const assert = require("node:assert/strict");
async function verifyRunnableSelection({ query, jobs }) {
  const types = ["fairness-repair", "fairness-audit"];
  await query(`INSERT INTO wiki_jobs (id,job_type,status,payload,updated_at)
    SELECT 'fairness-future-' || i, 'fairness-repair','queued',
      jsonb_build_object('notBefore',to_char(statement_timestamp() AT TIME ZONE 'UTC' + interval '1 day',
        'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')), statement_timestamp() - interval '2 days'
    FROM generate_series(1,20) i`);
  await query(`INSERT INTO wiki_jobs (id,job_type,status,payload,updated_at) VALUES
    ('fairness-ready-a','fairness-repair','queued','{}',statement_timestamp()),
    ('fairness-ready-b','fairness-audit','queued','{}',statement_timestamp()),
    ('fairness-ready-c','fairness-repair','queued','{}',statement_timestamp())`);
  const before = (await query("SELECT id,status,payload,version FROM wiki_jobs WHERE job_type=ANY($1::text[]) ORDER BY id", [types])).rows;
  assert.deepEqual((await jobs.readRunnableJobs({ types, limit: 2 })).map(job => job.id), ["fairness-ready-a", "fairness-ready-b"]);
  const page = await jobs.readRunnableJobs({ types, limit: 4 });
  assert.deepEqual(page.slice(0,3).map(job => job.id), ["fairness-ready-a", "fairness-ready-b", "fairness-ready-c"]);
  assert.ok(page[3].id.startsWith("fairness-future-"), "deferred tasks remain observable when capacity permits");
  assert.deepEqual((await query("SELECT id,status,payload,version FROM wiki_jobs WHERE job_type=ANY($1::text[]) ORDER BY id", [types])).rows, before);
  await query(`UPDATE wiki_jobs SET payload=jsonb_build_object('notBefore',
    to_char(statement_timestamp() AT TIME ZONE 'UTC' - interval '1 second','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
    WHERE id='fairness-future-1'`);
  assert.equal((await jobs.readRunnableJobs({ types: [types[0]], limit: 1 }))[0].id, "fairness-future-1", "due retry reenters the eligible prefix");
  await query(`UPDATE wiki_jobs SET payload='{"notBefore":"not-a-date"}'::jsonb WHERE id='fairness-future-1'`);
  assert.equal((await jobs.readRunnableJobs({ types: [types[0]], limit: 1 }))[0].id, "fairness-future-1", "malformed legacy timestamp does not crash or disappear from observation");
  await query("DELETE FROM wiki_jobs WHERE job_type=ANY($1::text[])", [types]);
}
module.exports = { verifyRunnableSelection };
