"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

test("external nightly preflight requires all secrets and https", async () => {
  const { inspectExternalNightlyConfig } = await import("../scripts/smoke-external-nightly-preflight.mjs");
  const missing = inspectExternalNightlyConfig({ WIKI_SMOKE_URL: "http://example.com" });
  const valid = inspectExternalNightlyConfig({
    WIKI_SMOKE_URL: "https://wiki.example.com",
    WIKI_SMOKE_USERNAME: "admin",
    WIKI_SMOKE_PASSWORD: "secret",
    WIKI_SMOKE_FEISHU_VERIFICATION_TOKEN: "token"
  });

  assert.equal(missing.ok, false);
  assert.match(missing.error, /https/);
  assert.ok(missing.missing.includes("WIKI_SMOKE_PASSWORD"));
  assert.equal(valid.ok, true);
  assert.deepEqual(valid.missing, []);
});
