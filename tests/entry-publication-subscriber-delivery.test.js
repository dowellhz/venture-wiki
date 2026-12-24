"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createEventBus } = require("../shared/event-bus.js");
const { ENTRY_EVENTS } = require("../shared/domain-events.js");
const { createEntryPublicationEffectsService } = require("../entry/entry-publication-effects-service.js");

function fixture() {
  const bus = createEventBus();
  let checkpoint = {};
  const service = createEntryPublicationEffectsService({ eventBus: bus, readEntry: async () => ({ id: "entry", status: "已发布" }) });
  const job = { id: "publication", payload: { version: 1, entryId: "entry", effects: [] } };
  const save = async patch => { checkpoint = { ...checkpoint, ...structuredClone(patch) }; };
  return { bus, job, service, save, snapshot: () => checkpoint,
    run: () => service.runPublicationEffects({ job, context: { checkpointData: checkpoint, checkpoint: save } }) };
}

test("uncertain external delivery does not block independent internal retry or replay acknowledged subscribers", async () => {
  const f = fixture(); let external = 0; let internal = 0;
  f.bus.on(ENTRY_EVENTS.PUBLISHED, () => { external++; throw new Error("response lost"); }, { id: "external" });
  f.bus.on(ENTRY_EVENTS.PUBLISHED, () => { internal++; if (internal === 1) throw new Error("queue temporarily unavailable"); }, { id: "internal", replaySafe: true });
  assert.equal((await f.run()).status, "delivery_uncertain");
  assert.equal(external, 1);
  assert.equal(internal, 2);
  assert.equal(f.snapshot().publicationSubscribers.deliveries.internal.status, "acknowledged");
  assert.equal((await f.run()).status, "delivery_uncertain");
  assert.equal(external, 1);
  assert.equal(internal, 2);
});

test("restart after external success without checkpoint acknowledgement resumes only internal work", async () => {
  const f = fixture(); let external = 0; let internal = 0;
  f.bus.on(ENTRY_EVENTS.PUBLISHED, () => { external++; }, { id: "external" });
  f.bus.on(ENTRY_EVENTS.PUBLISHED, () => { internal++; }, { id: "internal", replaySafe: true });
  await assert.rejects(f.service.runPublicationEffects({ job: f.job, context: { checkpoint: async patch => {
    if (patch.publicationSubscribers?.deliveries.external?.status === "acknowledged") throw new Error("ack lost");
    await f.save(patch);
  } } }), /ack lost/);
  assert.equal(internal, 0);
  assert.equal((await f.run()).status, "delivery_uncertain");
  assert.equal(external, 1);
  assert.equal(internal, 1);
});

test("legacy event attempt does not regrant external delivery and retains internal spent attempts", async () => {
  const f = fixture(); let calls = 0;
  f.bus.on(ENTRY_EVENTS.PUBLISHED, () => assert.fail("legacy external attempt must not replay"), { id: "external" });
  f.bus.on(ENTRY_EVENTS.PUBLISHED, () => { calls++; }, { id: "internal", replaySafe: true });
  await f.save({ publicationEffectAttempts: { "0:published-event": 1 } });
  assert.equal((await f.run()).status, "delivery_uncertain");
  assert.equal(calls, 1);
  assert.equal(f.snapshot().publicationSubscribers.deliveries.internal.attempts, 2);
});

test("internal retry budget survives restart and changed subscriber manifests cannot silently replay", async () => {
  const f = fixture(); let calls = 0;
  f.bus.on(ENTRY_EVENTS.PUBLISHED, () => { calls++; throw new Error("unavailable"); }, { id: "internal", replaySafe: true });
  assert.equal((await f.run()).status, "retry_exhausted");
  assert.equal(calls, 3);
  assert.equal((await f.run()).status, "retry_exhausted");
  assert.equal(calls, 3);
  f.bus.on(ENTRY_EVENTS.PUBLISHED, () => assert.fail("changed manifest must be reconciled"), { id: "new" });
  assert.equal((await f.run()).code, "PUBLICATION_SUBSCRIBERS_CHANGED");
});


test("losing subscriber metadata after dispatch cannot fall back to whole-event replay", async () => {
  const f = fixture(); let calls = 0;
  f.bus.on(ENTRY_EVENTS.PUBLISHED, () => { calls++; throw new Error("unknown delivery"); }, { id: "external" });
  assert.equal((await f.run()).status, "delivery_uncertain");
  f.bus.getSubscribers = () => [{ id: "", replaySafe: false }];
  assert.equal((await f.run()).code, "PUBLICATION_SUBSCRIBERS_CHANGED");
  f.bus.getSubscribers = undefined;
  assert.equal((await f.run()).code, "PUBLICATION_SUBSCRIBERS_CHANGED");
  assert.equal(calls, 1);
});


test("uncertain delivery with a corrupt zero attempt count is not granted a new send", async () => {
  const f = fixture();
  f.bus.on(ENTRY_EVENTS.PUBLISHED, () => assert.fail("must not send"), { id: "external" });
  await f.save({ publicationSubscribers: { version: 1, manifest: [{ id: "external", replaySafe: false }],
    deliveries: { external: { attempts: 0, status: "uncertain" } } } });
  assert.equal((await f.run()).code, "PUBLICATION_EFFECT_HISTORY_INVALID");
});

for (const thrown of [false, true]) {
  test(`permanent internal subscriber failure persists while independent delivery succeeds (throws=${thrown})`, async () => {
    const f = fixture(); let failed = 0; let independent = 0;
    const failure = { ok: false, code: "SUBSCRIBER_IDENTITY_CONFLICT", retryable: false, error: "identity conflict" };
    f.bus.on(ENTRY_EVENTS.PUBLISHED, () => {
      failed++;
      if (thrown) throw Object.assign(new Error(failure.error), { code: failure.code, retryable: false });
      return failure;
    }, { id: "blocked", replaySafe: true });
    f.bus.on(ENTRY_EVENTS.PUBLISHED, () => { independent++; }, { id: "independent", replaySafe: true });
    for (let restart = 0; restart < 2; restart++) {
      const service = createEntryPublicationEffectsService({ eventBus: f.bus, readEntry: async () => ({ id: "entry", status: "已发布" }) });
      const result = await service.runPublicationEffects({ job: f.job, context: { checkpointData: f.snapshot(), checkpoint: f.save } });
      assert.equal(result.code, "PUBLICATION_SUBSCRIBER_BLOCKED");
      assert.equal(result.retryable, false);
      assert.equal(result.failures[0].code, failure.code);
    }
    assert.equal(failed, 1);
    assert.equal(independent, 1);
    assert.equal(f.snapshot().publicationSubscribers.deliveries.blocked.attempts, 1);
    assert.equal(f.snapshot().publicationSubscribers.deliveries.independent.status, "acknowledged");
  });
}

test("non-replayable subscriber remains delivery-uncertain even for a permanent error", async () => {
  const f = fixture(); let calls = 0;
  f.bus.on(ENTRY_EVENTS.PUBLISHED, () => { calls++; return { ok: false, retryable: false, error: "response invalid" }; }, { id: "external" });
  assert.equal((await f.run()).status, "delivery_uncertain");
  assert.equal((await f.run()).status, "delivery_uncertain");
  assert.equal(calls, 1);
});
