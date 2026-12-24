"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createPlaywrightPageRenderer
} = require("../crawler/playwright-page-renderer.js");

test("Playwright page renderer reuses the browser and isolates each fetch in a context", async () => {
  let launches = 0;
  let contexts = 0;
  let closedContexts = 0;
  const browser = {
    isConnected: () => true,
    newContext: async () => {
      contexts += 1;
      return {
        newPage: async () => ({
          goto: async () => ({ status: () => 200 }),
          waitForLoadState: async () => {},
          title: async () => "Acme raises Series A",
          content: async () => "<html><body>Acme raised $20M.</body></html>",
          evaluate: async () => "Acme raised $20M in a Series A led by Example Ventures.",
          url: () => "https://example.com/acme",
          close: async () => {}
        }),
        close: async () => { closedContexts += 1; }
      };
    },
    close: async () => {}
  };
  const renderer = createPlaywrightPageRenderer({
    browserType: {
      launch: async () => {
        launches += 1;
        return browser;
      }
    }
  });

  const first = await renderer.render("https://example.com/acme");
  const second = await renderer.render("https://example.com/acme-2");

  assert.equal(first.ok, true);
  assert.equal(first.engine, "playwright");
  assert.match(first.text, /Series A/);
  assert.equal(second.ok, true);
  assert.equal(launches, 1);
  assert.equal(contexts, 2);
  assert.equal(closedContexts, 2);
  await renderer.close();
});

test("Playwright page renderer reports an infrastructure block when Chromium is unavailable", async () => {
  const renderer = createPlaywrightPageRenderer();
  const result = await renderer.render("https://example.com/acme");

  assert.equal(result.ok, false);
  assert.equal(result.errorCode, "PLAYWRIGHT_UNAVAILABLE");
  assert.equal(result.infrastructureFailure, true);
  assert.equal(result.fetchBlocked, true);
});
