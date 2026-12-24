"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createEntryPublicationEffectsService } = require("../entry/entry-publication-effects-service.js");
function fixture() {
  const calls = [];
  const entry = { id: "company", type: "公司", status: "已发布" };
  const deps = {
    readEntry: async id => id === "person" ? { id, type: "人物" } : entry,
    enqueueCeo: async payload => { calls.push(["ceo", payload]); return [{ ok: true }]; },
    enqueueRemediation: async payload => { calls.push(["repair", payload]); return { ok: true }; },
    eventBus: { emit: async (_event, payload) => { calls.push(["event", payload]); return { results: [] }; } },
    audit: { record: async () => {} }
  };
  const job = { id: "publication", payload: { version: 1, entryId: "company", event: { actor: "worker" }, effects: [
    { kind: "ceo-enrichment", personIds: ["person"] },
    { kind: "company-remediation", context: { remediationAttempt: 2 } }
  ] } };
  return { calls, entry, deps, job };
}
test("publication effects use committed entities and persist completed steps for resume", async () => {
  const f = fixture();
  let checkpoint;
  const service = createEntryPublicationEffectsService(f.deps);
  const result = await service.runPublicationEffects({ job: f.job, context: { checkpoint: async patch => { checkpoint = { ...checkpoint, ...structuredClone(patch) }; } } });
  assert.equal(result.ok, true);
  assert.deepEqual(f.calls.map(call => call[0]), ["ceo", "repair", "event"]);
  assert.equal(f.calls[0][1].company, f.entry);
  assert.equal(f.calls[1][1].context.remediationAttempt, 2);
  assert.equal(f.calls[2][1].publicationId, "publication");
  await service.runPublicationEffects({ job: f.job, context: { checkpointData: checkpoint } });
  assert.equal(f.calls.length, 3);
});
test("unpublished entry never triggers publication effects", async () => {
  const f = fixture(); f.entry.status = "已归档";
  assert.equal((await createEntryPublicationEffectsService(f.deps).runPublicationEffects({ job: f.job })).reason, "entry_not_published");
  assert.equal(f.calls.length, 0);
});

test("publication effects enqueue a revision-bound CEO recovery task", async () => {
  const f = fixture();
  let recovery;
  f.job.payload.effects = [{
    kind: "ceo-recovery",
    entryRevision: 7,
    initialFailure: { code: "MODEL_BUDGET_UNAVAILABLE", error: "budget unavailable" }
  }];
  f.deps.enqueueCeoRecovery = async payload => {
    recovery = payload;
    return { ok: true };
  };
  const result = await createEntryPublicationEffectsService(f.deps).runPublicationEffects({
    job: f.job,
    context: { checkpoint: async () => ({ ok: true }) }
  });
  assert.equal(result.ok, true);
  assert.equal(recovery.entryRevision, 7);
  assert.equal(recovery.entry, f.entry);
  assert.equal(recovery.publicationJobId, f.job.id);
});
test("publication checkpoint failure does not restart earlier completed steps on resume", async () => {
  const f = fixture();
  let checkpoint;
  await assert.rejects(createEntryPublicationEffectsService(f.deps).runPublicationEffects({ job: f.job, context: {
    checkpoint: async patch => {
      if (patch.publicationEffects?.["1:company-remediation"]) throw new Error("checkpoint failed");
      checkpoint = { ...checkpoint, ...structuredClone(patch) };
    }
  } }), /checkpoint failed/);
  await createEntryPublicationEffectsService(f.deps).runPublicationEffects({ job: f.job, context: { checkpointData: checkpoint, checkpoint: async () => {} } });
  assert.deepEqual(f.calls.map(call => call[0]), ["ceo", "repair", "repair", "event"]);
});

test("exhausted effect budget survives process restart without new external calls", async () => {
  const f = fixture();
  const result = await createEntryPublicationEffectsService(f.deps).runPublicationEffects({ job: f.job, context: {
    checkpointData: { publicationEffectAttempts: { "0:ceo-enrichment": 3 } }
  } });
  assert.equal(result.status, "retry_exhausted");
  assert.equal(f.calls.length, 0);
});


test("partially failed published event is not retried and remains visibly uncertain on restart", async () => {
  const f = fixture(); f.job.payload.effects = [];
  let emitted = 0;
  let checkpoint = {};
  f.deps.eventBus.emit = async () => { emitted += 1; return { results: [{ status: "rejected" }] }; };
  const save = async patch => { checkpoint = { ...checkpoint, ...structuredClone(patch) }; };
  const service = createEntryPublicationEffectsService(f.deps);
  const result = await service.runPublicationEffects({ job: f.job, context: { checkpoint: save } });
  assert.equal(result.code, "PUBLICATION_EVENT_DELIVERY_UNCERTAIN");
  assert.equal(checkpoint.publicationEventDelivery.status, "uncertain");
  assert.equal((await service.runPublicationEffects({ job: f.job, context: { checkpointData: checkpoint, checkpoint: save } })).status, "delivery_uncertain");
  assert.equal(emitted, 1);
});

test("lost completion acknowledgement cannot resend an externally delivered event", async () => {
  const f = fixture(); f.job.payload.effects = [];
  let checkpoint = {};
  const service = createEntryPublicationEffectsService(f.deps);
  await assert.rejects(service.runPublicationEffects({ job: f.job, context: { checkpoint: async patch => {
    if (patch.publicationEffects) throw new Error("completion acknowledgement lost");
    checkpoint = { ...checkpoint, ...structuredClone(patch) };
  } } }), /completion acknowledgement lost/);
  assert.equal(f.calls.length, 1);
  assert.equal(checkpoint.publicationEventDelivery.status, "dispatching");
  assert.equal((await service.runPublicationEffects({ job: f.job, context: { checkpointData: checkpoint } })).status, "delivery_uncertain");
  assert.equal(f.calls.length, 1);
});

test("unconfirmed or unavailable checkpoints prevent any side effects without retrying the save", async () => {
  for (const acknowledgement of [false, { ok: false, error: "storage unavailable" }, { conflict: true }]) {
    const f = fixture(); let saves = 0;
    await assert.rejects(createEntryPublicationEffectsService(f.deps).runPublicationEffects({ job: f.job, context: {
      checkpoint: async () => { saves += 1; return acknowledgement; }
    } }), { code: "PUBLICATION_CHECKPOINT_FAILED" });
    assert.equal(f.calls.length, 0);
    assert.equal(saves, 1);
  }
  const f = fixture();
  await assert.rejects(createEntryPublicationEffectsService(f.deps).runPublicationEffects({ job: f.job }), /require durable checkpoints/);
  assert.equal(f.calls.length, 0);
});

test("legacy unacknowledged event attempts and malformed history do not get a fresh send budget", async () => {
  const f = fixture(); f.job.payload.effects = [];
  const service = createEntryPublicationEffectsService(f.deps);
  assert.equal((await service.runPublicationEffects({ job: f.job, context: {
    checkpointData: { publicationEffectAttempts: { "0:published-event": 1 } }
  } })).status, "delivery_uncertain");
  for (const count of [-1, "invalid", 1.5]) {
    assert.equal((await service.runPublicationEffects({ job: f.job, context: {
      checkpointData: { publicationEffectAttempts: { "0:published-event": count } }
    } })).code, "PUBLICATION_EFFECT_HISTORY_INVALID");
  }
  assert.equal(f.calls.length, 0);
});

test("non-retryable enqueue failure keeps its code and stops across service reconstruction", async () => {
  for (const thrown of [false, true]) {
    const f = fixture();
    let calls = 0;
    let checkpoint = {};
    const failure = { ok: false, code: "JOB_IDENTITY_CONFLICT", retryable: false, error: "job identity changed" };
    f.deps.enqueueCeo = async () => {
      calls++;
      if (thrown) throw Object.assign(new Error(failure.error), { code: failure.code, retryable: false });
      return [failure];
    };
    for (let restart = 0; restart < 2; restart++) {
      const result = await createEntryPublicationEffectsService(f.deps).runPublicationEffects({ job: f.job, context: {
        checkpointData: checkpoint, checkpoint: async patch => { checkpoint = { ...checkpoint, ...structuredClone(patch) }; }
      } });
      assert.equal(result.ok, false);
      assert.equal(result.code, failure.code);
      assert.equal(result.retryable, false);
      assert.equal(result.status, "blocked");
      assert.equal(result.effect, "0:ceo-enrichment");
    }
    assert.equal(calls, 1);
    assert.equal(checkpoint.publicationEffectAttempts["0:ceo-enrichment"], 1);
    assert.equal(checkpoint.publicationEffectFailures["0:ceo-enrichment"].code, failure.code);
    assert.equal(f.calls.length, 0);
    assert.equal(f.entry.status, "已发布");
  }
});

test("a failed blocked-state checkpoint does not trigger an in-process enqueue retry", async () => {
  const f = fixture();
  let calls = 0;
  let checkpoint = {};
  f.deps.enqueueCeo = async () => {
    calls++;
    return [{ ok: false, code: "JOB_IDENTITY_CONFLICT", retryable: false, error: "conflict" }];
  };
  await assert.rejects(createEntryPublicationEffectsService(f.deps).runPublicationEffects({ job: f.job, context: {
    checkpoint: async patch => {
      if (patch.publicationEffectFailures) return { ok: false };
      checkpoint = { ...checkpoint, ...structuredClone(patch) };
    }
  } }), { code: "PUBLICATION_CHECKPOINT_FAILED" });
  assert.equal(calls, 1);
  assert.equal(checkpoint.publicationEffectAttempts["0:ceo-enrichment"], 1);
  assert.equal(checkpoint.publicationEffectFailures, undefined);
});

test("transient enqueue failures still retry within the durable effect allowance", async () => {
  const f = fixture();
  let calls = 0;
  let checkpoint = {};
  f.deps.enqueueCeo = async () => ++calls === 1
    ? [{ ok: false, code: "QUEUE_UNAVAILABLE", retryable: true, error: "temporary" }] : [{ ok: true }];
  const result = await createEntryPublicationEffectsService(f.deps).runPublicationEffects({ job: f.job, context: {
    checkpoint: async patch => { checkpoint = { ...checkpoint, ...structuredClone(patch) }; }
  } });
  assert.equal(result.ok, true);
  assert.equal(calls, 2);
  assert.equal(checkpoint.publicationEffectAttempts["0:ceo-enrichment"], 2);
  assert.equal(checkpoint.publicationEffects["0:ceo-enrichment"], true);
  assert.equal(checkpoint.publicationEffectFailures, undefined);
});

test("invalid persisted effect failure cannot reopen dispatch", async () => {
  for (const failure of [null, {}, { ok: true }, { ok: false, retryable: true, error: "changed" }]) {
    const f = fixture();
    const result = await createEntryPublicationEffectsService(f.deps).runPublicationEffects({ job: f.job, context: {
      checkpointData: { publicationEffectFailures: { "0:ceo-enrichment": failure } }
    } });
    assert.equal(result.code, "PUBLICATION_EFFECT_HISTORY_INVALID");
    assert.equal(f.calls.length, 0);
  }
});
