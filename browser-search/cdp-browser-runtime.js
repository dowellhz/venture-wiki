"use strict";

const { createChromiumBrowserRuntime } = require("./chromium-browser-runtime.js");

function createCdpBrowserRuntime({
  browserType,
  endpoint,
  connectOptions = {},
  ...runtimeOptions
} = {}) {
  if (!browserType?.connectOverCDP) throw new TypeError("browserType.connectOverCDP is required");
  const normalizedEndpoint = normalizeCdpEndpoint(endpoint);
  if (!normalizedEndpoint) throw new TypeError("a loopback CDP endpoint is required");
  return createChromiumBrowserRuntime({
    ...runtimeOptions,
    chromium: {
      launch: () => browserType.connectOverCDP(normalizedEndpoint, connectOptions)
    }
  });
}

function normalizeCdpEndpoint(value) {
  try {
    const url = new URL(String(value || "").trim());
    if (!["http:", "https:", "ws:", "wss:"].includes(url.protocol)) return "";
    if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(url.hostname)) return "";
    return url.toString().replace(/\/$/, "");
  } catch {
    return "";
  }
}

module.exports = { createCdpBrowserRuntime, normalizeCdpEndpoint };
