"use strict";
const { Result } = require("../shared/result.js");

function createDurableHealthAlertService({ readState, writeState, acquireLease, deliver,
  channel = "audit", now = () => Date.now(), cooldownMs = 4 * 3600000, maxAttempts = 3 }) {
  async function reconcile(alerts = []) {
    const release = await acquireLease();
    if (!release) return Result.ok({ skipped: true, reason: "alert_lease_active" });
    try {
      const state = await readState() || {};
      const active = new Set();
      for (const alert of alerts) {
        const key = `${alert.code}:${alert.sourceId || "radar"}`;
        active.add(key);
        const previous = state[key];
        const changed = !previous?.active || previous.alert.severity !== alert.severity;
        state[key] = { ...previous, alert, active: true, channel,
          status: changed ? "pending" : previous.status,
          attempts: changed ? 0 : previous.attempts,
          nextAttemptAt: changed ? 0 : previous.nextAttemptAt,
          observedAt: new Date(now()).toISOString() };
      }
      for (const [key, item] of Object.entries(state)) {
        if (!active.has(key) && item.active) state[key] = { ...item, active: false, status: "pending", attempts: 0, nextAttemptAt: 0 };
      }
      await persist(state, release);
      let delivered = 0;
      for (const [key, item] of Object.entries(state)) {
        if (Number(item.nextAttemptAt || 0) > now()) continue;
        if (!item.active && item.status === "delivered") continue;
        if (item.attempts >= maxAttempts) item.attempts = 0; // A completed cooldown starts a new bounded delivery window.
        release.signal?.throwIfAborted();
        item.attempts = Number(item.attempts || 0) + 1;
        item.status = "delivering";
        item.nextAttemptAt = now() + Math.min(cooldownMs, 60000 * 2 ** item.attempts);
        await persist(state, release);
        try {
          const result = await deliver({ fingerprint: key, event: item.active ? "active" : "recovered",
            alert: item.alert, attempt: item.attempts, channel, signal: release.signal });
          if (result?.ok === false) throw new Error(result.error || "Health alert delivery failed");
          item.status = "delivered";
          item.lastDeliveredAt = new Date(now()).toISOString();
          item.nextAttemptAt = now() + cooldownMs;
          item.attempts = 0;
          item.error = "";
          delivered += 1;
        } catch (error) {
          item.status = "pending";
          item.error = error?.message || String(error);
          if (item.attempts >= maxAttempts) item.nextAttemptAt = now() + cooldownMs;
        }
        await persist(state, release);
      }
      return Result.ok({ delivered, channel });
    } finally { await release(); }
  }
  async function persist(state, release) {
    release.signal?.throwIfAborted();
    const result = await writeState(state, release.lease);
    if (result === false || result?.ok === false) throw new Error(result?.error || "Health alert state persistence failed");
  }
  return { reconcile };
}
module.exports = { createDurableHealthAlertService };
