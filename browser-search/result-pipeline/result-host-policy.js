"use strict";

function applyResultHostPolicy(results = [], policy = {}) {
  const blocked = normalizeHosts(policy.blockedHosts);
  const high = normalizeHosts(policy.highPriorityHosts);
  const low = normalizeHosts(policy.lowPriorityHosts);
  return (Array.isArray(results) ? results : []).map((result) => {
    const hostname = getHostname(result?.url);
    if (!hostname || matchesHost(hostname, blocked)) return null;
    const rankingSignals = [...(Array.isArray(result.rankingSignals) ? result.rankingSignals : [])];
    let sourceWeight = Number(result.sourceWeight) || 0;
    if (matchesHost(hostname, high)) {
      sourceWeight += 0.01;
      rankingSignals.push("high_priority_host");
    }
    if (matchesHost(hostname, low)) {
      sourceWeight -= 0.01;
      rankingSignals.push("low_priority_host");
    }
    return { ...result, hostname, sourceWeight, rankingSignals };
  }).filter(Boolean);
}

function limitResultsPerHost(results = [], maxPerHost = 0) {
  const limit = Math.max(0, Math.floor(Number(maxPerHost) || 0));
  if (!limit) return [...results];
  const counts = new Map();
  return results.filter((result) => {
    const hostname = result.hostname || getHostname(result.url);
    const count = counts.get(hostname) || 0;
    if (count >= limit) return false;
    counts.set(hostname, count + 1);
    return true;
  });
}

function normalizeHosts(values) {
  const source = Array.isArray(values) ? values : String(values || "").split(",");
  return Array.from(new Set(source.map((value) => String(value || "").trim().toLowerCase().replace(/^\.+/, "")).filter(Boolean)));
}

function matchesHost(hostname, hosts) {
  return hosts.some((host) => hostname === host || hostname.endsWith(`.${host}`));
}

function getHostname(value) {
  try {
    return new URL(String(value || "")).hostname.toLowerCase();
  } catch {
    return "";
  }
}

module.exports = { applyResultHostPolicy, getHostname, limitResultsPerHost, matchesHost };
