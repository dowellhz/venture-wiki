"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createInvestorRelationshipSubscription
} = require("../identity/investor-relationship-subscription.js");

test("funding event subscription uses source revision as its idempotent effect key", async () => {
  const calls = [];
  const subscription = createInvestorRelationshipSubscription({
    projectFundingRelationships: async (payload) => {
      calls.push(payload);
      return { ok: true, projected: 1 };
    }
  });
  const event = {
    eventId: "event_1",
    eventType: "us-company.funding-updated.v1",
    aggregateId: "us_1",
    payload: { sourceRevision: "funding:3:abc" }
  };

  assert.equal(subscription.effectKey(event), "us_1:funding:3:abc");
  assert.deepEqual(await subscription.handler(event), { ok: true, projected: 1 });
  assert.deepEqual(calls, [{ companyId: "us_1", sourceRevision: "funding:3:abc", eventId: "event_1" }]);
});

test("funding event subscription throws so the outbox retries failed projection", async () => {
  const subscription = createInvestorRelationshipSubscription({
    projectFundingRelationships: async () => ({ ok: false, code: "IDENTITY_PENDING", error: "identity pending" })
  });

  await assert.rejects(
    () => subscription.handler({ eventId: "event_2", aggregateId: "us_2", payload: {} }),
    (error) => error.code === "IDENTITY_PENDING"
  );
});
