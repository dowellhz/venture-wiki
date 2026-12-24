"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createWeeklyFinancingSubscriptionStoreAdapter,
  syncPostgresSubscriptions
} = require("../weekly-financing/subscription-store-adapter.js");

test("weekly financing subscription adapter prefers dedicated Postgres operations", async () => {
  const calls = [];
  const adapter = createWeeklyFinancingSubscriptionStoreAdapter({
    postgresWikiStore: {
      listWeeklyFinancingSubscriptions: async () => [{ email: "a@example.com" }],
      subscribeWeeklyFinancingEmail: async (payload) => calls.push(["subscribe", payload]),
      unsubscribeWeeklyFinancingEmail: async (email) => calls.push(["unsubscribe", email])
    }
  });

  assert.deepEqual(await adapter.readSubscriptions(), [{ email: "a@example.com" }]);
  await adapter.writeSubscriptions([
    { email: "a@example.com", status: "active", source: "test" },
    { email: "b@example.com", status: "unsubscribed" }
  ]);

  assert.deepEqual(calls, [
    ["subscribe", { email: "a@example.com", source: "test" }],
    ["unsubscribe", "b@example.com"]
  ]);
});

test("weekly financing subscription adapter does not fall back from Postgres to generic app state", async () => {
  const calls = [];
  const adapter = createWeeklyFinancingSubscriptionStoreAdapter({
    postgresWikiStore: {
      isEnabled: () => true,
      readAppStateValue: async () => calls.push("read-app-state"),
      writeAppStateValue: async () => calls.push("write-app-state")
    },
    readFallbackSubscriptions: async () => [{ email: "local@example.com" }]
  });
  await assert.rejects(adapter.readSubscriptions(), /dedicated weekly financing subscription reader unavailable/);
  await assert.rejects(adapter.writeSubscriptions([{ email: "a@example.com" }]), /dedicated weekly financing subscription writer unavailable/);
  assert.deepEqual(calls, []);
});

test("weekly financing subscription adapter preserves explicit local fallback", async () => {
  let local = [{ email: "local@example.com" }];
  const localAdapter = createWeeklyFinancingSubscriptionStoreAdapter({
    readFallbackSubscriptions: async () => local,
    writeFallbackSubscriptions: async (next) => { local = next; }
  });
  assert.deepEqual(await localAdapter.readSubscriptions(), local);
  await localAdapter.writeSubscriptions([{ email: "next@example.com" }]);
  assert.deepEqual(local, [{ email: "next@example.com" }]);
});

test("weekly financing subscription adapter rejects read-only fallback and skips invalid sync rows", async () => {
  const adapter = createWeeklyFinancingSubscriptionStoreAdapter();
  await assert.rejects(adapter.writeSubscriptions([]), /store is read-only/);

  const calls = [];
  await syncPostgresSubscriptions({
    subscribeWeeklyFinancingEmail: async (payload) => calls.push(payload)
  }, [null, {}, { email: "a@example.com", status: "unsubscribed" }]);
  assert.deepEqual(calls, [{ email: "a@example.com", source: "weekly-financing" }]);
});
