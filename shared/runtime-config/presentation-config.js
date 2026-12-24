"use strict";

const DEFAULT_PRESENTON_TIMEOUT_MS = 180_000;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

function getPresentationRendererConfig(env = process.env) {
  const baseUrl = normalizePresentonBaseUrl(env.PRESENTON_BASE_URL);
  const requestedProvider = String(env.PRESENTATION_RENDERER || "").trim().toLowerCase();
  const provider = requestedProvider === "presenton" ? "presenton" : "pptxgenjs";
  return {
    provider,
    presenton: {
      enabled: provider === "presenton" && Boolean(baseUrl),
      baseUrl,
      username: String(env.PRESENTON_USERNAME || ""),
      password: String(env.PRESENTON_PASSWORD || ""),
      template: String(env.PRESENTON_TEMPLATE || "executive").trim() || "executive",
      timeoutMs: boundedInteger(
        env.PRESENTON_TIMEOUT_MS,
        DEFAULT_PRESENTON_TIMEOUT_MS,
        30_000,
        300_000
      )
    }
  };
}

function normalizePresentonBaseUrl(value) {
  const source = String(value || "").trim();
  if (!source) return "";
  try {
    const url = new URL(source);
    const isLoopbackHttp = url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname);
    if (url.protocol !== "https:" && !isLoopbackHttp) return "";
    url.pathname = url.pathname.replace(/\/+$/, "");
    url.search = "";
    url.hash = "";
    return url.toString().replace(/\/$/, "");
  } catch {
    return "";
  }
}

function boundedInteger(value, fallback, minimum, maximum) {
  const parsed = Math.floor(Number(value));
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(minimum, Math.min(maximum, parsed));
}

module.exports = {
  DEFAULT_PRESENTON_TIMEOUT_MS,
  getPresentationRendererConfig,
  normalizePresentonBaseUrl
};
