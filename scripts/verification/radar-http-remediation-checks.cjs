"use strict";
const assert = require("node:assert/strict");
const http = require("node:http");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const { json } = require("../../shared/http-utils.js");
const { createHttpRemediationFixture } = require("./radar-http-remediation-fixture.cjs");

const { runRepairProcess } = require("./radar-http-repair-process.cjs");

async function verifyHttpRemediationRecovery(deps) {
  const f = await createHttpRemediationFixture(deps);
  const password = randomUUID();
  const auth = f.createAuth();
  assert.equal((await auth.createUser({ username: "admin", password, role: "admin" })).ok, true);
  assert.equal((await auth.createUser({ username: "reader", password, role: "user" })).ok, true);
  let server, base, loseResponse = false;
  async function open() {
    const router = f.createRouter((res, payload, status, headers) => {
      if (loseResponse && payload.findingId === f.findingId) { loseResponse = false; res.destroy(); return; }
      return json(res, payload, status, headers);
    });
    server = http.createServer((req, res) => {
      router.handle(req, res, new URL(req.url, "http://127.0.0.1")).then(handled => {
        if (!handled) json(res, { ok: false }, 404);
      }).catch(error => json(res, { ok: false, error: error.message }, error.statusCode || 500));
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    base = `http://127.0.0.1:${server.address().port}`;
  }
  const close = async () => { if (server?.listening) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())); };
  async function request(path, cookie = "", body) {
    const response = await fetch(base + path, { method: body === undefined ? "GET" : "POST",
      headers: { cookie, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(10000) });
    return { status: response.status, body: await response.json(), cookie: response.headers.get("set-cookie")?.split(";")[0] || "" };
  }
  const prepare = "/api/wiki-lint/remediation/prepare";
  const statusPath = "/api/wiki-lint/status?repairLimit=20";
  try {
    await open();
    assert.equal((await request(statusPath)).status, 401);
    assert.equal((await request(prepare, "", { findingId: f.findingId })).status, 401);
    const reader = await request("/api/auth/login", "", { username: "reader", password });
    assert.equal(reader.status, 200);
    assert.equal((await request(prepare, reader.cookie, { findingId: f.findingId })).status, 403);
    assert.equal((await request(statusPath, reader.cookie)).status, 200);
    assert.equal((await f.jobs.readJobSummaries({ types: ["wiki-lint-remediation"] })).some(job => job.payload.entryId === f.entryId), false);
    const admin = await request("/api/auth/login", "", { username: "admin", password });
    assert.equal(admin.status, 200);
    loseResponse = true;
    const lost = await request(prepare, admin.cookie, { findingId: f.findingId, executionContext: { radarBusinessTaskId: "forged" } }).catch(error => ({ error }));
    assert.ok(lost.error, JSON.stringify(lost));
    const retried = await request(prepare, admin.cookie, { findingId: f.findingId });
    assert.equal(retried.status, 200, JSON.stringify(retried.body));
    const scheduled = retried.body.scheduled[0];
    assert.equal(scheduled.duplicate, true);
    const jobId = scheduled.job.id;
    assert.equal(scheduled.job.payload.businessTaskId, f.taskId);
    assert.equal(scheduled.job.payload.attempt, 1);
    const task = response => response.body.remediation.items.find(item => item.findingId === f.findingId).tasks[0];
    assert.equal(task(await request(statusPath, admin.cookie)).status, "queued");
    await close(); await open();
    assert.equal(task(await request(statusPath, admin.cookie)).status, "queued", "new server and auth instances load persisted session and queue");
    const first = await runRepairProcess({ ...deps, jobId, leaseId: "http-owner-1", fault: "before-commit" });
    assert.equal(first.counts.modelCalls, 1);
    assert.equal(first.counts.searches, 1);
    assert.deepEqual(await f.readBody(), f.entry);
    const checkpointed = await f.jobs.findJob(jobId);
    assert.ok(checkpointed.checkpoint.wikiLintResearch.completedStages.includes("researched"));
    assert.ok(checkpointed.checkpoint.wikiLintPatch.completedStages.includes("generated"));
    const charged = await f.readLedger();
    assert.equal(charged.calls.length, 1);
    assert.equal(charged.calls[0].status, "succeeded");
    await f.expireLease(jobId);
    const second = await runRepairProcess({ ...deps, jobId, leaseId: "http-owner-2", fault: "after-commit" });
    assert.equal((await f.readBody()).companyIntroData.basicInfo.成立时间, "2026年6月");
    assert.equal(second.counts.modelCalls, 0);
    assert.equal(second.counts.searches, 0);
    await f.expireLease(jobId);
    const third = await runRepairProcess({ ...deps, jobId, leaseId: "http-owner-3", fault: "" });
    assert.equal(third.completed.duplicate, true);
    assert.equal(third.completed.applied, true);
    assert.deepEqual(third.counts, { modelCalls: 0, searches: 0, runtimeLoads: 0 });
    assert.deepEqual(await f.readLedger(), charged);
    assert.equal(task(await request(statusPath, reader.cookie)).status, "completed");
    const finalJobs = (await f.jobs.readJobSummaries({ types: ["wiki-lint-remediation"] })).filter(job => job.payload.entryId === f.entryId);
    assert.equal(finalJobs.length, 1);
    assert.equal(finalJobs[0].payload.attempt, 1);
    assert.equal((await f.readBody()).summary, f.entry.summary);
    const visible = await request(`/api/entries/detail?entryId=${encodeURIComponent(f.entryId)}`, reader.cookie);
    assert.equal(visible.status, 200, JSON.stringify(visible.body));
    assert.equal(visible.body.entry.companyIntroData.basicInfo.成立时间, "2026年6月");
    assert.equal(visible.body.entry.summary, f.entry.summary);
    assert.equal(visible.body.sources[0].id, "http-repair-source");
  } finally { await close(); }
}
module.exports = { verifyHttpRemediationRecovery };
