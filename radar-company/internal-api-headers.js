"use strict";

const { readFileSync } = require("node:fs");
const path = require("node:path");

function createInternalApiHeaders(deps = {}) {
  const dataDir = deps.dataDir;
  const getRuntimeEnvValue = deps.getRuntimeEnvValue || (() => "");

  return function internalApiHeaders(headers = {}) {
    const token = readInternalApiToken({ dataDir, getRuntimeEnvValue });
    return token ? { ...headers, "X-Internal-Worker-Token": token } : headers;
  };
}

function readInternalApiToken({ dataDir, getRuntimeEnvValue }) {
  const envToken = String(getRuntimeEnvValue("INTERNAL_API_TOKEN") || "").trim();
  if (envToken) return envToken;
  const tokenFile = String(getRuntimeEnvValue("INTERNAL_API_TOKEN_FILE") || path.join(dataDir, "internal-api-token")).trim();
  try {
    return readFileSync(tokenFile, "utf8").replace(/[\r\n]/g, "").trim();
  } catch {
    return "";
  }
}

module.exports = {
  createInternalApiHeaders,
  readInternalApiToken
};
