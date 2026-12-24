"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createManualEvidenceWorkService } = require("../radar-company/manual-evidence-work-service.js");
function fixture({ budgetFailure = false, lost = false, historical = false, createLeaseMonitor } = {}) {
  const digest = "a".repeat(64), ref = `financing-radar-sources/${"b".repeat(24)}-${digest}.txt`;
  const source = { sourceTextRef: ref, sourceTextSnapshot: { version: 1, ref, digest, byteSize: 100 },
    sourceTextTruncated: false, manualEvidenceEvaluationStatus: "pending", manualEvidenceUrls: [] };
  const events = []; let candidate = { id: "c", autoIngestTaskId: "original", autoIngestDraftId: "draft" };
  if (historical) candidate.manualEvidenceEvaluation = { status: "succeeded", model: "legacy" };
  let released;
  const coordinator = { isDurable: () => true,
    claimCandidate: async () => ({ ok: true, claimed: true, claim: { candidate, work: { version: 1 } } }),
    checkpointCandidate: async (claim, _checkpoint, options) => {
      events.push("source"); candidate = { ...candidate, ...options.candidateSourcePatch };
      return { ok: true, claim: { ...claim, candidate, work: { version: 2 } } };
    }, releaseCandidate: async (claim, input) => { events.push("release"); released = input;
      assert.equal(claim.work.version, 3); return lost ? { ok: false, error: "lease lost" } : { ok: true }; } };
  const service = createManualEvidenceWorkService({ store: { readFinancingRadarState: async () => ({ candidates: [candidate] }) }, coordinator, createLeaseMonitor,
    prepareBudget: async claim => { events.push("budget"); return { ok: !budgetFailure, error: "unknown historical usage", code: "MIGRATION_REQUIRED",
      claim: { ...claim, work: { version: 3 } }, context: { radarBusinessTaskId: "original", modelCallBudget: { marker: true } } }; } });
  return { service, source, events, candidate: () => candidate, released: () => released };
}

test("manual evidence saves source before opening original budget and conditionally releases the current claim", async () => {
  const f = fixture();
  const result = await f.service.run("c", async (candidate, context) => {
    await context.persistPreparedEvidence({ ...candidate, ...f.source }); f.events.push("model");
    assert.equal(context.radarBusinessTaskId, "original"); assert(context.modelCallBudget);
    return { ok: true, candidate: { ...candidate, autoIngestTaskId: "stale-empty" }, ready: true };
  });
  assert.equal(result.ok, true); assert.deepEqual(f.events, ["source", "budget", "model", "release"]);
  assert.equal(f.released().candidatePatch.autoIngestTaskId, "original");
});

test("unknown original budget preserves prepared source without evaluating or resetting the candidate", async () => {
  const f = fixture({ budgetFailure: true });
  const result = await f.service.run("c", async (candidate, context) => {
    await context.persistPreparedEvidence({ ...candidate, ...f.source }); assert.fail("no model allowed");
  });
  assert.equal(result.code, "MIGRATION_REQUIRED"); assert.equal(f.candidate().sourceTextRef, f.source.sourceTextRef);
  assert.equal(f.released().candidatePatch, undefined); assert.equal(f.candidate().autoIngestDraftId, "draft");
});

test("lost final ownership refuses success even after source and evaluation completed", async () => {
  const f = fixture({ lost: true });
  const result = await f.service.run("c", async (candidate, context) => {
    await context.persistPreparedEvidence({ ...candidate, ...f.source }); return { ok: true, candidate };
  });
  assert.equal(result.code, "RADAR_MANUAL_EVIDENCE_RELEASE_FAILED");
});


test("legacy manual evaluations with unknown usage retain new sources but cannot spend a fresh quota", async () => {
  const f = fixture({ historical: true });
  const result = await f.service.run("c", async (candidate, context) => {
    await context.persistPreparedEvidence({ ...candidate, ...f.source }); assert.fail("legacy usage must be reconciled");
  });
  assert.equal(result.code, "RADAR_MANUAL_EVIDENCE_HISTORY_REQUIRED");
  assert.equal(f.candidate().sourceTextRef, f.source.sourceTextRef); assert.equal(f.released().candidatePatch, undefined);
});
test("automatic recovery reserves its attempt before execution and preserves a completed stage on stale dispatch", async () => {
  const candidate = { id: "c" };
  let checkpoint = { manualEvidenceProgress: { urls: ["https://current.test/"], fetchBudget: { version: 1, attempts: [] } } };
  let called = 0;
  const coordinator = { isDurable: () => true,
    claimCandidate: async () => ({ ok: true, claimed: true, claim: { candidate, work: { checkpoint } } }),
    checkpointCandidate: async (claim, patch) => { checkpoint = { ...checkpoint, ...patch }; return { ok: true, claim: { ...claim, work: { checkpoint } } }; },
    releaseCandidate: async (_claim, input) => { checkpoint = { ...checkpoint, ...input.checkpoint }; return { ok: true }; }
  };
  const service = createManualEvidenceWorkService({ store: { readFinancingRadarState: async () => ({ candidates: [candidate] }) },
    coordinator, prepareBudget: async () => {}, now: () => 100 });
  const operation = async (_candidate, context) => {
    called++; assert.equal(checkpoint.manualEvidenceRecovery.attempts, 1);
    assert.deepEqual(context.manualEvidenceRecoveryUrls, ["https://current.test/"]);
    throw new Error("interrupted");
  };
  assert.equal((await service.run("c", operation, { resumeManualEvidence: true })).ok, false);
  assert.equal((await service.run("c", operation, { resumeManualEvidence: true })).code, "RADAR_EVIDENCE_RECOVERY_NOT_DUE");
  assert.equal(called, 1);
  checkpoint.manualEvidence = { stage: "evaluated" };
  assert.equal((await service.run("c", operation, { resumeManualEvidence: true })).code, "RADAR_EVIDENCE_RECOVERY_NOT_DUE");
  assert.equal(checkpoint.manualEvidence.stage, "evaluated");
});
test("reevaluation recovery refuses a changed source before spending or replacing its request", async () => {
  const sourceSnapshot = { version: 1, ref: "old", digest: "old-digest", byteSize: 10 };
  const candidate = { id: "c", sourceTextSnapshot: { ...sourceSnapshot, ref: "new" } };
  const checkpoint = { manualEvidenceRequest: { mode: "reevaluate", sourceSnapshot }, manualEvidence: { stage: "waiting" } };
  let released;
  const service = createManualEvidenceWorkService({ store: { readFinancingRadarState: async () => ({ candidates: [candidate] }) },
    coordinator: { isDurable: () => true,
      claimCandidate: async () => ({ ok: true, claimed: true, claim: { candidate, work: { checkpoint } } }),
      checkpointCandidate: async () => assert.fail("no reservation for obsolete source"),
      releaseCandidate: async (_claim, input) => { released = input; return { ok: true }; }
    }, prepareBudget: async () => assert.fail("no model budget opened") });
  const result = await service.run("c", async () => assert.fail("no evaluation"), { resumeManualEvidence: true });
  assert.equal(result.code, "RADAR_EVIDENCE_RECOVERY_NOT_DUE");
  assert.equal(released.checkpoint, undefined);
  assert.equal(checkpoint.manualEvidenceRequest.sourceSnapshot.ref, "old");
});
test("completion receipt is saved atomically with the candidate and returned only after confirmed release", async () => {
  const f = fixture();
  const result = await f.service.run("c", async (candidate, context) => {
    await context.persistPreparedEvidence({ ...candidate, ...f.source });
    return { ok: true, candidate: { ...candidate, ...f.source }, pages: [{ text: "retained" }], failures: [],
      evaluation: { status: "failed" }, ready: false };
  });
  assert.equal(result.ok, true);
  assert.equal(result.receipt.outcome, "saved_evaluation_failed");
  assert.equal(f.released().status, "waiting");
  assert.equal(f.released().checkpoint.manualEvidence.stage, "waiting");
  assert.equal(result.receipt.evaluationStatus, "failed");
  assert.equal(result.receipt.sourceCount, 1);
  assert.deepEqual(f.released().candidatePatch.manualEvidenceReceipt, result.receipt);
  assert.deepEqual(f.released().checkpoint.manualEvidence.receipt, result.receipt);
  const lost = fixture({ lost: true });
  const failed = await lost.service.run("c", async (candidate, context) => {
    await context.persistPreparedEvidence({ ...candidate, ...lost.source }); return { ok: true, candidate };
  });
  assert.equal(failed.ok, false); assert.equal(failed.receipt, undefined);
});
test("a successful assessment with insufficient evidence is complete and not retried as a model failure", async () => {
  const f = fixture();
  const result = await f.service.run("c", async (candidate, context) => {
    await context.persistPreparedEvidence({ ...candidate, ...f.source });
    return { ok: true, candidate, ready: false, evaluation: { status: "succeeded" } };
  });
  assert.equal(result.receipt.outcome, "saved_waiting_evidence");
  assert.equal(f.released().checkpoint.manualEvidence.stage, "evaluated");
});
test("lost lease aborts the operation and monitor stops before final release", async () => {
  let lose, stopped = false;
  const f = fixture({ createLeaseMonitor: ({ onLost }) => { lose = onLost; return { check: async () => {}, stop: async () => { stopped = true; } }; } });
  const result = await f.service.run("c", async (candidate, context) => {
    await context.persistPreparedEvidence({ ...candidate, ...f.source });
    lose(Object.assign(new Error("lost owner"), { code: "RADAR_CANDIDATE_LEASE_LOST" }));
    assert.equal(context.signal.aborted, true);
    return { ok: true, candidate };
  });
  assert.equal(result.ok, false); assert.equal(result.code, "RADAR_CANDIDATE_LEASE_LOST");
  assert.equal(stopped, true); assert.equal(f.released().status, "waiting"); assert.equal(result.receipt, undefined);
});
for (const attemptMs of [100, 1000]) test(`active time reservation cancels at ${attemptMs}ms and blocks only exhausted total budget`, async () => {
  const { prepareManualEvidenceTimeBudget } = require("../radar-company/manual-evidence-time-budget.js");
  const candidate = { id: "c", sourceTextRef: "retained" };
  let checkpoint = {}, expired = false, cleared = false, expire, entered, elapsed = 0;
  const started = new Promise(resolve => { entered = resolve; });
  const coordinator = { isDurable: () => true,
    claimCandidate: async () => ({ ok: true, claimed: true, claim: { candidate, work: { candidateKey: "c", leaseId: "lease", version: 1, checkpoint } } }),
    checkpointCandidate: async (claim, patch) => { checkpoint = { ...checkpoint, ...patch }; return { ok: true, claim: { ...claim, work: { ...claim.work, checkpoint } } }; },
    releaseCandidate: async (_claim, input) => { checkpoint = { ...checkpoint, ...input.checkpoint }; assert.equal(input.candidatePatch, undefined); return { ok: true }; }
  };
  const service = createManualEvidenceWorkService({ store: { readFinancingRadarState: async () => ({ candidates: [candidate] }) }, coordinator,
    prepareBudget: async () => assert.fail("no model"), now: () => 100, monotonicNow: () => elapsed,
    prepareTimeBudget: claim => prepareManualEvidenceTimeBudget(claim, 1000, 100, attemptMs),
    createTimeLimit: (parent, duration) => {
      assert.equal(parent, null); assert.equal(duration, attemptMs); const controller = new AbortController();
      expire = () => { expired = true; elapsed = attemptMs; controller.abort(); };
      return { signal: controller.signal, timedOut: () => expired, clear: () => { cleared = true; } };
    } });
  const pending = service.run("c", async (_candidate, context) => {
    assert.equal(checkpoint.manualEvidenceTimeBudget.reservation.ms, attemptMs); entered();
    await new Promise((_resolve, reject) => context.signal.addEventListener("abort", () => reject(context.signal.reason), { once: true }));
  });
  await started; expire();
  const result = await pending;
  assert.equal(result.code, attemptMs === 1000 ? "RADAR_EVIDENCE_TIME_BUDGET_EXHAUSTED" : "RADAR_EVIDENCE_TIME_ATTEMPT_EXHAUSTED");
  assert.equal(Boolean(checkpoint.manualEvidenceRecovery?.blocked), attemptMs === 1000);
  assert.equal(checkpoint.manualEvidenceTimeBudget.chargedMs, attemptMs);
  assert.equal(checkpoint.manualEvidence.stage, "waiting"); assert.equal(cleared, true);
  assert.equal(candidate.sourceTextRef, "retained");
});

test("saved sources with exhausted model evaluation persist a recovery block and keep the failure receipt", async () => {
  for (const code of ["MODEL_BUDGET_EXHAUSTED", "MODEL_OPERATION_BUDGET_EXHAUSTED"]) {
    const f = fixture();
    const result = await f.service.run("c", async (candidate, context) => {
      await context.persistPreparedEvidence({ ...candidate, ...f.source });
      return { ok: true, candidate: { ...candidate, ...f.source }, evaluation: { status: "failed", code, error: "used up" } };
    });
    assert.equal(result.ok, true);
    assert.equal(result.receipt.outcome, "saved_evaluation_failed");
    assert.equal(f.released().checkpoint.manualEvidence.code, code);
    assert.equal(f.released().checkpoint.manualEvidenceRecovery.blocked, true);
    assert.equal(f.released().candidatePatch.sourceTextRef, f.source.sourceTextRef);
  }
});
test("retention after cancellation still requires the current durable owner and cannot open model budget", async () => {
  for (const owned of [true, false]) {
    const abort = new AbortController(); let saved = false, released;
    const source = fixture().source;
    const candidate = { id: "c" };
    const service = createManualEvidenceWorkService({ store: { readFinancingRadarState: async () => ({ candidates: [candidate] }) },
      coordinator: { isDurable: () => true,
        claimCandidate: async () => ({ ok: true, claimed: true, claim: { candidate, work: { version: 1 } } }),
        checkpointCandidate: async (claim, checkpoint, options) => {
          assert.equal(abort.signal.aborted, true); assert.equal(options.candidateSourcePatch.sourceTextRef, source.sourceTextRef);
          if (!owned) return { ok: false, error: "lease lost" };
          saved = true; return { ok: true, claim: { ...claim, candidate: { ...candidate, ...source }, work: { version: 2, checkpoint } } };
        }, releaseCandidate: async (_claim, input) => { released = input; return { ok: owned, error: "lease lost" }; }
      }, prepareBudget: async () => assert.fail("retention must not open a model session") });
    const result = await service.run("c", async (_candidate, context) => {
      abort.abort();
      await context.persistRetainedEvidenceProgress(source, { urls: ["https://one.test/"], completed: [] });
    }, { signal: abort.signal });
    assert.equal(result.ok, false); assert.equal(saved, owned); assert.equal(released.candidatePatch, undefined);
    if (owned) assert.equal(released.checkpoint.manualEvidence.sourceSnapshot.ref, source.sourceTextRef);
  }
});
test("lost source checkpoint returns independent retention receipt even when final release fails", async () => {
  const source = fixture().source, candidate = { id: "c" };
  const work = { candidateKey: "key", leaseId: "old", version: 3 };
  const receipt = { id: "independent", sourceSnapshot: source.sourceTextSnapshot };
  let retained = 0;
  const service = createManualEvidenceWorkService({ store: {
    readFinancingRadarState: async () => ({ candidates: [candidate] }),
    retainManualEvidenceSource: async (identity, patch) => {
      retained++; assert.deepEqual(identity, work); assert.equal(patch.sourceTextRef, source.sourceTextRef);
      return { ok: true, receipt };
    }
  }, coordinator: { isDurable: () => true,
    claimCandidate: async () => ({ ok: true, claimed: true, claim: { candidate, work } }),
    checkpointCandidate: async () => ({ ok: false, error: "lease replaced" }),
    releaseCandidate: async (_claim, input) => {
      assert.equal(input.candidatePatch, undefined); return { ok: false, error: "lease replaced" };
    }
  }, prepareBudget: async () => assert.fail("must not call model") });
  const result = await service.run("c", async (_candidate, context) => {
    await context.persistRetainedEvidenceProgress(source, { urls: [], completed: [] });
  });
  assert.equal(result.code, "RADAR_MANUAL_EVIDENCE_RELEASE_FAILED");
  assert.deepEqual(result.retentionReceipt, receipt); assert.equal(retained, 1);
  assert.deepEqual(candidate, { id: "c" });
});
