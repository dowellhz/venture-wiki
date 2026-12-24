"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

test("entry pdf download smoke parses explicit options", async () => {
  const { readOptions } = await import("../scripts/smoke-entry-pdf-download.mjs");

  const options = readOptions([
    "--url", "http://example.test/",
    "--entry", "entry_company",
    "--limit", "3",
    "--min-pdf-bytes", "2048"
  ], {
    WIKI_SMOKE_USERNAME: "admin",
    WIKI_SMOKE_PASSWORD: "secret"
  });

  assert.equal(options.baseUrl, "http://example.test");
  assert.equal(options.entryId, "entry_company");
  assert.equal(options.candidateLimit, 3);
  assert.equal(options.minPdfBytes, 2048);
  assert.equal(options.username, "admin");
  assert.equal(options.password, "secret");
  assert.equal(options.timeoutMs, 30000);
});

test("entry pdf download smoke validates button and pdf response", async () => {
  const { evaluateEntryPdfSmoke } = await import("../scripts/smoke-entry-pdf-download.mjs");

  const result = evaluateEntryPdfSmoke({
    candidate: { id: "entry_company" },
    pageCheck: {
      detailFound: true,
      downloadButtonFound: true,
      buttonEntryId: "entry_company"
    },
    pdfCheck: {
      ok: true,
      status: 200,
      contentType: "application/pdf",
      bytes: 4096,
      minBytes: 1024,
      pdfMagic: true
    }
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.failures, []);
});

test("entry pdf download smoke rejects broken pdf responses", async () => {
  const { evaluateEntryPdfSmoke } = await import("../scripts/smoke-entry-pdf-download.mjs");

  const result = evaluateEntryPdfSmoke({
    candidate: { id: "entry_company" },
    pageCheck: { detailFound: true, downloadButtonFound: false },
    pdfCheck: {
      ok: true,
      status: 200,
      contentType: "text/html",
      bytes: 20,
      minBytes: 1024,
      pdfMagic: false
    }
  });

  assert.equal(result.ok, false);
  assert.ok(result.failures.some((failure) => /PDF download button/.test(failure)));
  assert.ok(result.failures.some((failure) => /content type/.test(failure)));
  assert.ok(result.failures.some((failure) => /%PDF/.test(failure)));
  assert.ok(result.failures.some((failure) => /too small/.test(failure)));
});
