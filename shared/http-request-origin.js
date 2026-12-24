"use strict";

const { isIP } = require("node:net");
const { getRuntimeEnvValue } = require("./runtime-config.js");

const LOOPBACK_ADDRESSES = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const PROXY_ORIGIN_HEADERS = [
  "forwarded",
  "x-forwarded-for",
  "x-forwarded-host",
  "x-forwarded-proto",
  "x-real-ip",
  "cf-connecting-ip",
  "true-client-ip"
];

function isDirectLoopbackRequest(req) {
  if (hasProxyOriginHeaders(req)) return false;
  const address = String(req?.socket?.remoteAddress || req?.connection?.remoteAddress || "").trim();
  return LOOPBACK_ADDRESSES.has(address);
}

function hasProxyOriginHeaders(req) {
  const headers = req?.headers || {};
  return PROXY_ORIGIN_HEADERS.some((name) => String(headers[name] || "").trim());
}

function getWikiPublicHostname() {
  const publicUrl = getRuntimeEnvValue("WIKI_PUBLIC_URL") || getRuntimeEnvValue("MCP_PUBLIC_URL");
  const url = URL.canParse(publicUrl) ? new URL(publicUrl) : null;
  return url?.protocol === "https:" ? url.hostname : "";
}

function matchesHostname(hostname, domain) {
  return Boolean(domain && (hostname === domain ||
    (!isIP(domain) && hostname.endsWith(`.${domain}`))));
}

module.exports = {
  getWikiPublicHostname,
  hasProxyOriginHeaders,
  isDirectLoopbackRequest,
  matchesHostname
};
