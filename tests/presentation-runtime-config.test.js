"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  getPresentationRendererConfig,
  normalizePresentonBaseUrl
} = require("../shared/runtime-config/presentation-config.js");

test("presentation runtime config keeps Engineer Notebook renderer as default and makes Presenton explicit", () => {
  const local = getPresentationRendererConfig({
    PRESENTON_BASE_URL: "http://127.0.0.1:40000/",
    PRESENTON_TEMPLATE: "executive",
    PRESENTON_TIMEOUT_MS: "220000"
  });
  assert.equal(local.provider, "pptxgenjs");
  assert.equal(local.presenton.enabled, false);
  assert.equal(local.presenton.baseUrl, "http://127.0.0.1:40000");
  assert.equal(local.presenton.timeoutMs, 220_000);

  const explicit = getPresentationRendererConfig({
    PRESENTATION_RENDERER: "presenton",
    PRESENTON_BASE_URL: "http://127.0.0.1:40000/"
  });
  assert.equal(explicit.provider, "presenton");
  assert.equal(explicit.presenton.enabled, true);

  const unsafe = getPresentationRendererConfig({
    PRESENTATION_RENDERER: "presenton",
    PRESENTON_BASE_URL: "http://presenton.internal:40000"
  });
  assert.equal(unsafe.presenton.enabled, false);
  assert.equal(unsafe.presenton.baseUrl, "");
});

test("presentation runtime config accepts HTTPS and clamps timeout", () => {
  assert.equal(normalizePresentonBaseUrl("https://presenton.example.com/api/"), "https://presenton.example.com/api");
  const config = getPresentationRendererConfig({
    PRESENTATION_RENDERER: "presenton",
    PRESENTON_BASE_URL: "https://presenton.example.com",
    PRESENTON_TIMEOUT_MS: "1"
  });
  assert.equal(config.presenton.timeoutMs, 30_000);
});
