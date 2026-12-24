"use strict";

const { createCache } = require("../shared/cache.js");

const SENSITIVE_COOKIE_NAME = /auth|login|account|email|user|profile|session|token|credential/i;

function createSearchEngineTokenCache({
  policies = {},
  now = () => Date.now()
} = {}) {
  const records = createCache({ name: "search-engine-token", maxSize: Math.max(1, Object.keys(policies || {}).length || 8), now });
  const normalizedPolicies = Object.fromEntries(
    Object.entries(policies || {}).map(([engine, policy]) => [normalizeEngine(engine), normalizePolicy(policy)])
  );

  function getContextOptions(engine) {
    const key = normalizeEngine(engine);
    const record = records.get(key);
    if (!record) return {};
    return {
      storageState: {
        cookies: clone(record.cookies),
        origins: []
      }
    };
  }

  function capture(engine, cookies = []) {
    const key = normalizeEngine(engine);
    const policy = normalizedPolicies[key];
    if (!policy?.allowedCookieNames.size) return { stored: 0 };
    const safeCookies = (Array.isArray(cookies) ? cookies : [])
      .filter((cookie) => policy.allowedCookieNames.has(String(cookie?.name || "")))
      .filter((cookie) => !SENSITIVE_COOKIE_NAME.test(String(cookie?.name || "")))
      .filter((cookie) => domainAllowed(cookie?.domain, policy.allowedDomains))
      .map(toStorageCookie);
    if (!safeCookies.length) {
      records.delete(key);
      return { stored: 0 };
    }
    records.set(key, { cookies: safeCookies, expiresAt: now() + policy.ttlMs }, { ttlMs: policy.ttlMs });
    return { stored: safeCookies.length };
  }

  function status() {
    const engines = {};
    for (const [engine, record] of records.entries()) {
      if (record.expiresAt <= now()) continue;
      engines[engine] = { cookieCount: record.cookies.length, expiresAt: record.expiresAt };
    }
    return { size: Object.keys(engines).length, engines };
  }

  return { capture, getContextOptions, status };
}

function normalizePolicy(policy = {}) {
  return {
    allowedCookieNames: new Set((policy.allowedCookieNames || []).map((name) => String(name || "").trim()).filter(Boolean)),
    allowedDomains: (policy.allowedDomains || []).map((domain) => String(domain || "").toLowerCase()).filter(Boolean),
    ttlMs: Math.max(60000, Math.min(3600000, Number(policy.ttlMs) || 900000))
  };
}

function domainAllowed(domain = "", allowedDomains = []) {
  const normalized = String(domain || "").replace(/^\./, "").toLowerCase();
  return allowedDomains.some((allowed) => normalized === allowed || normalized.endsWith(`.${allowed}`));
}

function toStorageCookie(cookie = {}) {
  return {
    name: String(cookie.name || ""),
    value: String(cookie.value || ""),
    domain: String(cookie.domain || ""),
    path: String(cookie.path || "/"),
    expires: Number(cookie.expires) || -1,
    httpOnly: Boolean(cookie.httpOnly),
    secure: Boolean(cookie.secure),
    sameSite: ["Strict", "Lax", "None"].includes(cookie.sameSite) ? cookie.sameSite : "Lax"
  };
}

function normalizeEngine(value = "") {
  return String(value || "").trim().toLowerCase();
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

module.exports = { createSearchEngineTokenCache };
