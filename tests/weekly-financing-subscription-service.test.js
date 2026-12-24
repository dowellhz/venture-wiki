const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createWeeklyFinancingSubscriptionService,
  normalizeEmail,
  normalizeSubscriptionList
} = require("../weekly-financing/subscription-service.js");

test("weekly financing subscription service subscribes and unsubscribes normalized emails", async () => {
  let subscriptions = [];
  const service = createWeeklyFinancingSubscriptionService({
    readSubscriptions: async () => subscriptions,
    writeSubscriptions: async (next) => { subscriptions = next; },
    now: () => "2026-07-05T00:00:00.000Z"
  });

  const subscribed = await service.subscribeEmail({ email: "Reader <Reader@Example.COM>", source: "test" });
  assert.equal(subscribed.ok, true);
  assert.equal(subscribed.email, "reader@example.com");
  assert.deepEqual(await service.listActiveEmails(), ["reader@example.com"]);

  const unsubscribed = await service.unsubscribeEmail({ email: "reader@example.com" });
  assert.equal(unsubscribed.ok, true);
  assert.deepEqual(await service.listActiveEmails(), []);
  assert.equal((await service.listSubscriptions())[0].status, "unsubscribed");
});

test("weekly financing subscription service rejects invalid emails", async () => {
  const service = createWeeklyFinancingSubscriptionService();
  const result = await service.subscribeEmail({ email: "not-an-email" });

  assert.equal(result.ok, false);
  assert.equal(normalizeEmail("Wiki <wiki@example.com>"), "wiki@example.com");
});

test("weekly financing subscription service reactivates existing records without duplication", async () => {
  let subscriptions = [{
    id: "sub_1",
    email: "reader@example.com",
    status: "unsubscribed",
    createdAt: "2026-07-01T00:00:00.000Z",
    unsubscribedAt: "2026-07-02T00:00:00.000Z"
  }];
  const service = createWeeklyFinancingSubscriptionService({
    readSubscriptions: async () => subscriptions,
    writeSubscriptions: async (next) => { subscriptions = next; },
    now: () => "2026-07-05T00:00:00.000Z"
  });

  const result = await service.subscribeEmail({ email: "READER@example.com" });

  assert.equal(result.ok, true);
  assert.equal(subscriptions.length, 1);
  assert.equal(subscriptions[0].status, "active");
  assert.equal(subscriptions[0].unsubscribedAt, "");
});

test("weekly financing subscription service reports missing and read-only writes", async () => {
  const missing = createWeeklyFinancingSubscriptionService({
    readSubscriptions: async () => []
  });
  const missingResult = await missing.unsubscribeEmail({ email: "reader@example.com" });
  assert.equal(missingResult.ok, false);
  assert.match(missingResult.error, /订阅不存在/);

  await assert.rejects(
    missing.subscribeEmail({ email: "reader@example.com" }),
    /store is read-only/
  );
});

test("weekly financing subscription normalizer rejects malformed rows and fills defaults", () => {
  assert.deepEqual(normalizeSubscriptionList(null), []);
  assert.deepEqual(normalizeSubscriptionList([
    "Reader <reader@example.com>",
    { email: "invalid", status: "unsubscribed" }
  ]), [{
    id: "weekly_sub_reader@example.com",
    email: "reader@example.com",
    status: "active",
    createdAt: "",
    updatedAt: "",
    unsubscribedAt: "",
    source: "weekly-financing"
  }]);
});
