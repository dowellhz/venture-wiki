"use strict";
const assert = require("node:assert/strict");
const http = require("node:http");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const { json } = require("../../shared/http-utils.js");
const { createHttpApprovalFixture } = require("./radar-http-approval-fixture.cjs");
async function verifyHttpApprovalRecovery(deps) {
  const f = await createHttpApprovalFixture(deps), password = randomUUID(), auth = f.createAuth();
  for (const [username, role] of [["admin", "admin"], ["reader", "user"]]) {
    assert.equal((await auth.createUser({ username, password, role })).ok, true);
  }
  let server, base, loseResponse = false;
  async function open() {
    const router = f.createRouter((res, payload, status, headers) => {
      if (loseResponse && payload.ok) { loseResponse = false; res.destroy(); return; }
      return json(res, payload, status, headers);
    });
    server = http.createServer((req, res) => {
      router.handle(req, res, new URL(req.url, "http://127.0.0.1")).then(handled => {
        if (!handled) json(res, { ok: false }, 404);
      }).catch(error => json(res, { ok: false, error: error.message }, error.statusCode || 500));
    });
    server.listen(0, "127.0.0.1"); await once(server, "listening");
    base = `http://127.0.0.1:${server.address().port}`;
  }
  const close = async () => { if (server?.listening) await new Promise(resolve => server.close(resolve)); };
  async function request(path, cookie, body) {
    const response = await fetch(base + path, { method: "POST", headers: { cookie: cookie || "", "content-type": "application/json" },
      body: JSON.stringify(body), signal: AbortSignal.timeout(10000) });
    return { status: response.status, body: await response.json(), cookie: response.headers.get("set-cookie")?.split(";")[0] || "" };
  }
  const path = "/api/drafts/approve", payload = { draftId: f.draftId, qualityProfile: "financing_radar",
    executionContext: { radarBusinessTaskId: "forged" }, candidateExecution: { taskId: "forged", leaseId: "forged" }, executionLease: { leaseId: "forged" } };
  try {
    await open();
    assert.equal((await request(path, "", payload)).status, 401);
    const reader = await request("/api/auth/login", "", { username: "reader", password });
    assert.equal((await request(path, reader.cookie, payload)).status, 403);
    assert.equal(f.counts().modelCalls, 0);
    const admin = await request("/api/auth/login", "", { username: "admin", password });
    f.setFault("refresh-after-review");
    const refreshFailure = await request(path, admin.cookie, payload);
    assert.equal(refreshFailure.body.ok, false, JSON.stringify(refreshFailure));
    assert.match(JSON.stringify(refreshFailure.body), /division by zero/);
    assert.deepEqual(await f.readDraft(), f.draft);
    assert.deepEqual(await f.readSource(), f.source);
    assert.equal((await f.published()).length, 0);
    assert.equal(await f.versionCount(), 0);
    assert.deepEqual(f.counts(), { modelCalls: 1, committed: 0, entryWrites: 0 });
    const retained = await f.readCandidate();
    assert.ok(!retained.lease_id);
    assert.ok(retained.work_checkpoint.reviewStages.fundingParticipantReview.completedStages.includes("reviewed"));
    const savedLedger = await f.readLedger();
    await close(); await open();
    f.setFault("before-commit");
    const first = await request(path, admin.cookie, payload);
    assert.equal(first.body.ok, false, JSON.stringify(first));
    assert.match(JSON.stringify(first.body), /injected approval commit failure/);
    assert.deepEqual(await f.readDraft(), f.draft);
    assert.equal((await f.published()).length, 0);
    assert.equal(await f.versionCount(), 0);
    assert.equal(f.counts().modelCalls, 1);
    const charged = await f.readLedger();
    assert.deepEqual(charged, savedLedger, "refresh failure recovery must reuse the paid review");
    assert.equal(charged.calls.length, 1); assert.equal(charged.calls[0].status, "succeeded");
    await close(); await open();
    f.setFault("cancel-after-review");
    const cancelled = await request(path, admin.cookie, payload);
    assert.equal(cancelled.body.ok, false);
    assert.match(JSON.stringify(cancelled.body), /injected approval cancellation/);
    assert.deepEqual(await f.readDraft(), f.draft);
    assert.deepEqual(await f.readSource(), f.source);
    assert.equal((await f.published()).length, 0);
    assert.equal(await f.versionCount(), 0);
    assert.deepEqual(f.counts(), { modelCalls: 1, committed: 0, entryWrites: 0 });
    assert.deepEqual(await f.readLedger(), charged);
    f.setFault("");
    await f.blockVersionWrites(true);
    const versionFailure = await request(path, admin.cookie, payload);
    assert.equal(versionFailure.body.ok, false);
    assert.match(versionFailure.body.error, /fixture_version_failure/);
    assert.deepEqual(await f.readDraft(), f.draft);
    assert.equal((await f.published()).length, 0);
    assert.equal(await f.versionCount(), 0);
    assert.deepEqual(await f.readSource(), f.source);
    await f.blockVersionWrites(false);
    f.setFault("expire-after-write");
    const expired = await request(path, admin.cookie, payload);
    assert.equal(expired.body.ok, false, JSON.stringify(expired));
    assert.deepEqual(await f.readDraft(), f.draft);
    assert.equal((await f.published()).length, 0);
    assert.equal(await f.versionCount(), 0);
    assert.equal(f.counts().modelCalls, 1);
    assert.equal(f.counts().entryWrites, 2, "lease expired after actual entry write; transaction must roll back");
    assert.deepEqual(await f.readSource(), f.source);
    f.setFault(""); loseResponse = true;
    const lost = await request(path, admin.cookie, payload).catch(error => ({ error }));
    assert.ok(lost.error, JSON.stringify(lost));
    await close(); await open();
    assert.equal((await f.published()).length, 1);
    assert.equal(await f.readDraft(), null);
    await request(path, admin.cookie, payload);
    assert.equal((await f.published()).length, 1);
    assert.deepEqual(f.counts(), { modelCalls: 1, committed: 1, entryWrites: 3 });
    assert.deepEqual(await f.readLedger(), charged);
    const versions = await f.versions();
    assert.equal(versions.length, 1);
    const published = (await f.published())[0];
    assert.equal(versions[0].snapshot.companyIntro, published.companyIntro);
    assert.deepEqual(versions[0].snapshot.sourceIds, f.draft.sourceIds);
    assert.equal(published.currentVersionId, versions[0].id);
    assert.equal(published.currentVersionNo, 1);
    const candidate = await f.readCandidate();
    assert.equal(candidate.workflow_outcome, "published");
    assert.ok(!candidate.lease_id);
    assert.equal((await f.readSource()).parsedText, f.source.parsedText);
  } finally { await close(); }
}
module.exports = { verifyHttpApprovalRecovery };
