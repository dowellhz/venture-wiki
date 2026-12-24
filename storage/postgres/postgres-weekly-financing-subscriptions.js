"use strict";

function createPostgresWeeklyFinancingSubscriptionStore({ query } = {}) {
  async function listWeeklyFinancingSubscriptions() {
    const result = await query(`
      SELECT email, status, source, created_at, updated_at, unsubscribed_at
      FROM wiki_weekly_financing_subscriptions
      ORDER BY created_at DESC
    `);
    return (result?.rows || []).map(rowToSubscription);
  }

  async function subscribeWeeklyFinancingEmail({ email = "", source = "weekly-financing" } = {}) {
    const normalized = String(email || "").trim().toLowerCase();
    if (!normalized) return { ok: false, error: "email required" };
    await query(`
      INSERT INTO wiki_weekly_financing_subscriptions (email, status, source, created_at, updated_at, unsubscribed_at)
      VALUES ($1, 'active', $2, now(), now(), NULL)
      ON CONFLICT (email) DO UPDATE SET
        status = 'active',
        source = EXCLUDED.source,
        updated_at = now(),
        unsubscribed_at = NULL
    `, [normalized, String(source || "weekly-financing").trim()]);
    return { ok: true, email: normalized };
  }

  async function unsubscribeWeeklyFinancingEmail(email = "") {
    const normalized = String(email || "").trim().toLowerCase();
    if (!normalized) return { ok: false, error: "email required" };
    const result = await query(`
      UPDATE wiki_weekly_financing_subscriptions
      SET status = 'unsubscribed', updated_at = now(), unsubscribed_at = now()
      WHERE email = $1
    `, [normalized]);
    return Number(result?.rowCount || 0) > 0
      ? { ok: true, email: normalized }
      : { ok: false, error: "订阅不存在" };
  }

  return {
    listWeeklyFinancingSubscriptions,
    subscribeWeeklyFinancingEmail,
    unsubscribeWeeklyFinancingEmail
  };
}

function rowToSubscription(row = {}) {
  const email = String(row.email || "").trim().toLowerCase();
  return {
    id: `weekly_sub_${email}`,
    email,
    status: row.status === "unsubscribed" ? "unsubscribed" : "active",
    createdAt: dateText(row.created_at),
    updatedAt: dateText(row.updated_at),
    unsubscribedAt: dateText(row.unsubscribed_at),
    source: String(row.source || "weekly-financing").trim()
  };
}

function dateText(value) {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? String(value || "") : date.toISOString();
}

module.exports = {
  createPostgresWeeklyFinancingSubscriptionStore
};
