"use strict";

const { Result } = require("../shared/result.js");
const { extractEmailAddress, normalizeRecipients } = require("./email-sender.js");

const STATE_KEY = "weeklyFinancingEmailSubscriptions";

function createWeeklyFinancingSubscriptionService({
  readSubscriptions = async () => [],
  writeSubscriptions = null,
  now = () => new Date().toISOString()
} = {}) {
  async function listSubscriptions() {
    const list = await readSubscriptionList();
    return list.sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
  }

  async function listActiveEmails() {
    const list = await listSubscriptions();
    return normalizeRecipients(list.filter((item) => item.status === "active").map((item) => item.email));
  }

  async function subscribeEmail(payload = {}) {
    const normalized = normalizeEmail(payload.email || payload.address || payload);
    if (!normalized) return Result.fail("请输入有效 email 地址");
    const list = await readSubscriptionList();
    const existing = list.find((item) => item.email.toLowerCase() === normalized.toLowerCase());
    const timestamp = now();
    const next = existing
      ? list.map((item) => item.email.toLowerCase() === normalized.toLowerCase()
        ? { ...item, status: "active", updatedAt: timestamp, unsubscribedAt: "" }
        : item)
      : [{
        id: `weekly_sub_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        email: normalized,
        status: "active",
        createdAt: timestamp,
        updatedAt: timestamp,
        source: String(payload.source || "weekly-financing").trim()
      }, ...list];
    await writeSubscriptionList(next);
    return { ok: true, email: normalized, subscriptions: next.filter((item) => item.status === "active").length };
  }

  async function unsubscribeEmail(payload = {}) {
    const normalized = normalizeEmail(payload.email || payload.address || payload);
    if (!normalized) return Result.fail("请输入有效 email 地址");
    const list = await readSubscriptionList();
    const timestamp = now();
    let found = false;
    const next = list.map((item) => {
      if (item.email.toLowerCase() !== normalized.toLowerCase()) return item;
      found = true;
      return { ...item, status: "unsubscribed", updatedAt: timestamp, unsubscribedAt: timestamp };
    });
    if (!found) return Result.fail("订阅不存在");
    await writeSubscriptionList(next);
    return { ok: true, email: normalized, subscriptions: next.filter((item) => item.status === "active").length };
  }

  async function readSubscriptionList() {
    return normalizeSubscriptionList(await readSubscriptions());
  }

  async function writeSubscriptionList(list = []) {
    const normalized = normalizeSubscriptionList(list);
    if (typeof writeSubscriptions !== "function") throw new Error("weekly financing subscription store is read-only");
    await writeSubscriptions(normalized);
  }

  return {
    listSubscriptions,
    listActiveEmails,
    subscribeEmail,
    unsubscribeEmail
  };
}

function normalizeSubscriptionList(value = []) {
  return (Array.isArray(value) ? value : [])
    .map((item) => {
      const email = normalizeEmail(item?.email || item);
      if (!email) return null;
      return {
        id: String(item?.id || `weekly_sub_${email.toLowerCase()}`).trim(),
        email,
        status: item?.status === "unsubscribed" ? "unsubscribed" : "active",
        createdAt: String(item?.createdAt || item?.subscribedAt || "").trim(),
        updatedAt: String(item?.updatedAt || "").trim(),
        unsubscribedAt: String(item?.unsubscribedAt || "").trim(),
        source: String(item?.source || "weekly-financing").trim()
      };
    })
    .filter(Boolean);
}

function normalizeEmail(value = "") {
  try {
    return extractEmailAddress(String(value || "").trim()).toLowerCase();
  } catch {
    return "";
  }
}

module.exports = {
  STATE_KEY,
  createWeeklyFinancingSubscriptionService,
  normalizeSubscriptionList,
  normalizeEmail
};
