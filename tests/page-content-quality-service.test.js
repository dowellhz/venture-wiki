"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createPageContentQualityService
} = require("../crawler/page-content-quality-service.js");

test("page quality accepts substantive static content without browser upgrade", () => {
  const service = createPageContentQualityService({ minTextLength: 20 });
  const quality = service.assess({
    statusCode: 200,
    title: "Acme company profile",
    text: "Acme builds enterprise AI software for finance and operations teams.".repeat(8)
  });
  assert.equal(quality.verdict, "good");
  assert.equal(service.shouldRender(quality), false);
});

test("page quality upgrades empty SPA and anti-bot responses to browser rendering", () => {
  const service = createPageContentQualityService({ minTextLength: 20 });
  const spa = service.assess({
    statusCode: 200,
    text: "",
    rawHtml: '<html><body><div id="root"></div></body></html>'
  });
  const blocked = service.assess({
    statusCode: 403,
    text: "Access denied. Verify you are human."
  });
  assert.equal(spa.verdict, "bad");
  assert.equal(service.shouldRender(spa), true);
  assert.equal(blocked.verdict, "bad");
  assert.equal(service.shouldRender(blocked), true);
});

test("page quality never uses browser rendering to bypass login and paywall boundaries", () => {
  const service = createPageContentQualityService({ minTextLength: 20 });
  const quality = service.assess({
    url: "https://example.com/report",
    finalUrl: "https://example.com/login",
    statusCode: 200,
    text: "Sign in to read. Subscribe to continue."
  });
  assert.equal(quality.verdict, "bad");
  assert.equal(service.shouldRender(quality), false);
});

test("AI invalid verdict can only downgrade deterministic quality", () => {
  const service = createPageContentQualityService();
  const original = { verdict: "good", score: 100, signals: [] };
  assert.deepEqual(service.applyAiAudit(original, { valid: true }), original);
  assert.deepEqual(service.applyAiAudit(original, { valid: false, reason: "captcha" }), {
    verdict: "bad",
    score: 0,
    signals: ["ai_invalid"],
    aiReason: "captcha"
  });
});
