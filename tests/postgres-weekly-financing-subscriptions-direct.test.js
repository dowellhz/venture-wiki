"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createPostgresWeeklyFinancingSubscriptionStore
} = require("../storage/postgres/postgres-weekly-financing-subscriptions.js");

test("weekly financing subscription store normalizes lifecycle and mapped dates", async () => {
  const calls = [];
  const query = async (sql, params) => {
    calls.push({ sql, params });
    if (sql.includes("SELECT email")) {
      return { rows: [{
        email: "USER@EXAMPLE.COM ",
        status: "unsubscribed",
        source: "",
        created_at: new Date("2026-07-19T00:00:00.000Z"),
        updated_at: "invalid-date",
        unsubscribed_at: null
      }] };
    }
    if (sql.includes("UPDATE")) return { rowCount: params[0] === "missing@example.com" ? 0 : 1 };
    return { rowCount: 1 };
  };
  const store = createPostgresWeeklyFinancingSubscriptionStore({ query });

  assert.equal((await store.subscribeWeeklyFinancingEmail({})).ok, false);
  assert.equal((await store.unsubscribeWeeklyFinancingEmail("")).ok, false);
  const subscribed = await store.subscribeWeeklyFinancingEmail({
    email: " USER@EXAMPLE.COM ",
    source: ""
  });
  const removed = await store.unsubscribeWeeklyFinancingEmail("USER@EXAMPLE.COM");
  const missing = await store.unsubscribeWeeklyFinancingEmail("missing@example.com");
  const listed = await store.listWeeklyFinancingSubscriptions();

  assert.deepEqual(subscribed, { ok: true, email: "user@example.com" });
  assert.deepEqual(removed, { ok: true, email: "user@example.com" });
  assert.equal(missing.ok, false);
  assert.deepEqual(listed[0], {
    id: "weekly_sub_user@example.com",
    email: "user@example.com",
    status: "unsubscribed",
    createdAt: "2026-07-19T00:00:00.000Z",
    updatedAt: "invalid-date",
    unsubscribedAt: "",
    source: "weekly-financing"
  });
  assert.deepEqual(calls[0].params, ["user@example.com", "weekly-financing"]);
});
