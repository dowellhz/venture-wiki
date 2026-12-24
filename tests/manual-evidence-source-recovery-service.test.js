"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const retry = { claimManualEvidenceSourceAcknowledgement: async () => ({ ok: true, claimed: true, claim: { id: "ack" } }),
  claimManualEvidenceSourceRecovery: async () => ({ ok: true, claimed: true, claim: { id: "claim" } }),
  finishManualEvidenceSourceRecovery: async () => ({ ok: true }) };
const { createManualEvidenceSourceRecoveryService } = require("../radar-company/manual-evidence-source-recovery-service.js");
function fixture({ missing = false, rejected = false, mismatched = false } = {}) {
  const events = [];
  const intent = { identity: { candidateKey: "deleted", leaseId: "old", version: 2 }, sourceSnapshot: { ref: "source", digest: "hash", byteSize: 10 } };
  const sourceStore = {
    listSourceRetentionIntents: async options => { assert.deepEqual(options, { limit: 20, scanLimit: 200 }); return ["intent"]; },
    readSourceRetentionIntent: async () => intent,
    readRadarCandidateSourceSnapshot: async () => { events.push("verify"); if (missing) throw new Error("source missing"); return "body"; },
    acknowledgeSourceRetentionIntent: async id => { assert.equal(id, "intent"); events.push("ack"); },
    commitSourceRetentionScan: async () => events.push("commit"), closeSourceRetentionScan: async () => events.push("close")
  };
  const service = createManualEvidenceSourceRecoveryService({ sourceStore, store: { ...retry, retainManualEvidenceSource: async (identity, patch) => {
    events.push("persist"); assert.deepEqual(identity, intent.identity); assert.deepEqual(patch.sourceTextSnapshot, intent.sourceSnapshot);
    return rejected ? { ok: false, error: "database unavailable" } : { ok: true, receipt: { candidateKey: mismatched ? "wrong" : "deleted", sourceSnapshot: intent.sourceSnapshot } };
  } } });
  return { service, events, sourceStore };
}
test("source recovery verifies bytes and confirms durable receipt before acknowledging local intent", async () => {
  const f = fixture(); const result = await f.service.consume();
  assert.equal(result.retained, 1); assert.deepEqual(result.failures, []); assert.deepEqual(f.events, ["verify", "persist", "ack", "commit"]);
  await f.service.stop(); assert.equal(f.events.at(-1), "close");
});
test("source recovery commits scan progress only after the complete batch", async () => {
  const f = fixture();
  const controller = new AbortController();
  f.sourceStore.readRadarCandidateSourceSnapshot = async () => {
    controller.abort();
    throw Object.assign(new Error("stopped"), { name: "AbortError" });
  };
  const result = await f.service.consume({ signal: controller.signal });
  assert.equal(result.ok, false); assert.equal(f.events.includes("commit"), false);
  assert.equal(f.events.includes("close"), true);
});
test("failed scan cursor commit closes the directory so the batch can replay", async () => {
  const f = fixture();
  f.sourceStore.commitSourceRetentionScan = async () => { throw new Error("cursor disk failed"); };
  const result = await f.service.consume();
  assert.equal(result.ok, false); assert.match(result.error, /cursor disk failed/);
  assert.equal(f.events.at(-1), "close");
});
test("missing body, unavailable database and wrong receipt preserve the pending intent", async () => {
  for (const options of [{ missing: true }, { rejected: true }, { mismatched: true }]) {
    const f = fixture(options); const result = await f.service.consume();
    assert.equal(result.retained, 0); assert.equal(result.failures.length, 1); assert.ok(!f.events.includes("ack"));
  }
});
test("source recovery respects cancellation and prevents overlapping passes", async () => {
  const f = fixture(); const abort = new AbortController(); abort.abort();
  assert.equal((await f.service.consume({ signal: abort.signal })).ok, false); assert.deepEqual(f.events, ["close"]);
  let resume; f.sourceStore.listSourceRetentionIntents = () => new Promise(resolve => { resume = resolve; });
  const pass = f.service.consume(); assert.equal((await f.service.consume()).scanned, 0);
  resume([]); assert.equal((await pass).ok, true);
});
test("active stage stays pending and successful stage recovery precedes local acknowledgement", async () => {
  for (const disposition of ["deferred", "restored"]) {
    const events = [];
    const intent = { version: 2, identity: { candidateKey: "key" }, sourceSnapshot: { ref: "source", digest: "hash", byteSize: 10 } };
    const service = createManualEvidenceSourceRecoveryService({ sourceStore: {
      listSourceRetentionIntents: async () => ["id"], readSourceRetentionIntent: async () => intent,
      readRadarCandidateSourceSnapshot: async () => "body", acknowledgeSourceRetentionIntent: async () => events.push("ack")
    }, store: { ...retry,
      retainManualEvidenceSource: async () => ({ ok: true, receipt: { candidateKey: "key", sourceSnapshot: intent.sourceSnapshot } }),
      restoreManualEvidenceSourceProgress: async value => { assert.equal(value, intent); events.push("stage"); return { ok: true, disposition, restored: disposition === "restored" }; }
    } });
    const result = await service.consume();
    assert.deepEqual(events, disposition === "deferred" ? ["stage"] : ["stage", "ack"]);
    assert.equal(result.deferred, disposition === "deferred" ? 1 : 0);
    assert.equal(result.restored, disposition === "restored" ? 1 : 0);
  }
});
test("unavailable retry ledger and exhausted allowance prevent body reads and writes", async () => {
  for (const reservation of [{ ok: false, error: "database unavailable" }, { ok: true, claimed: false, blocked: true }]) {
    const service = createManualEvidenceSourceRecoveryService({ sourceStore: {
      listSourceRetentionIntents: async () => ["id"], readSourceRetentionIntent: async () => ({ version: 1 }),
      readRadarCandidateSourceSnapshot: async () => assert.fail("must reserve before expensive body read")
    }, store: { ...retry, claimManualEvidenceSourceRecovery: async () => reservation,
      retainManualEvidenceSource: async () => assert.fail("must not write without allowance") } });
    const result = await service.consume(); assert.equal(result.retained, 0);
    assert.equal(result.blocked, reservation.blocked ? 1 : 0);
  }
});
test("failed local acknowledgements exhaust independently without rereading or rewriting retained body", async () => {
  const { reserveSourceRecoveryAttempt, finishSourceRecoveryAttempt } = require("../radar-company/manual-evidence-source-retry-policy.js");
  let state, now = 1000000, acknowledgements = 0;
  const service = createManualEvidenceSourceRecoveryService({ sourceStore: {
    listSourceRetentionIntents: async () => ["id"], readSourceRetentionIntent: async () => ({ version: 1 }),
    readRadarCandidateSourceSnapshot: () => assert.fail("completed source must not be reread"),
    acknowledgeSourceRetentionIntent: async () => { acknowledgements++; throw new Error("permission denied"); }
  }, store: {
    retainManualEvidenceSource: () => assert.fail("completed source must not be rewritten"),
    claimManualEvidenceSourceRecovery: async () => ({ ok: true, completed: true }),
    claimManualEvidenceSourceAcknowledgement: async () => {
      const result = reserveSourceRecoveryAttempt(state, now);
      if (result.claimed) state = result.state;
      return { ...result, claim: { id: "ack" } };
    }, finishManualEvidenceSourceRecovery: async (_claim, outcome) => {
      const result = finishSourceRecoveryAttempt(state, now, outcome); state = result.state; return result;
    }
  } });
  for (let attempt = 0; attempt < 3; attempt++) {
    assert.equal((await service.consume()).failures.length, 1); now += 300001;
  }
  const blocked = await service.consume(); assert.equal(blocked.blocked, 1);
  assert.equal(acknowledgements, 3); assert.equal(state.attempts, 3); assert.equal(state.status, "blocked");
});
