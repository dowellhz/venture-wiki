"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createCdpBrowserRuntime,
  normalizeCdpEndpoint
} = require("../browser-search/cdp-browser-runtime.js");

test("CDP browser runtime connects through a loopback endpoint and reuses the connection", async () => {
  const calls = [];
  const browser = {
    isConnected: () => true,
    on: () => {},
    newContext: async () => ({
      newPage: async () => ({ provider: "lightpanda" }),
      close: async () => {}
    }),
    close: async () => calls.push(["close"])
  };
  const runtime = createCdpBrowserRuntime({
    browserType: {
      connectOverCDP: async (...args) => {
        calls.push(args);
        return browser;
      }
    },
    endpoint: "http://127.0.0.1:9222/",
    connectOptions: { timeout: 2500 }
  });

  assert.equal(await runtime.withPage((page) => page.provider), "lightpanda");
  assert.equal(await runtime.withPage((page) => page.provider), "lightpanda");
  assert.deepEqual(calls[0], ["http://127.0.0.1:9222", { timeout: 2500 }]);
  assert.equal(calls.length, 1);
  await runtime.close();
  assert.deepEqual(calls.at(-1), ["close"]);
});

test("CDP browser runtime rejects non-loopback endpoints", () => {
  assert.equal(normalizeCdpEndpoint("http://127.0.0.1:9222"), "http://127.0.0.1:9222");
  assert.equal(normalizeCdpEndpoint("ws://localhost:9222/"), "ws://localhost:9222");
  assert.equal(normalizeCdpEndpoint("https://remote.example:9222"), "");
  assert.throws(() => createCdpBrowserRuntime({
    browserType: { connectOverCDP: async () => ({}) },
    endpoint: "http://remote.example:9222"
  }), /loopback CDP endpoint/);
});
