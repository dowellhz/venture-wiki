const assert = require("node:assert/strict");
const test = require("node:test");

async function loadSmokeModule() {
  return import("../scripts/smoke-legal-document-domain.mjs");
}

test("legal domain smoke options use the configured public URL and support asset-only mode", async () => {
  const { readOptions } = await loadSmokeModule();
  const options = readOptions(["--asset-only"], { WIKI_PUBLIC_URL: "https://wiki.example/" });
  assert.equal(options.baseUrl, "https://wiki.example");
  assert.equal(options.assetOnly, true);
  assert.equal(options.requirePdfButton, true);
  assert.equal(readOptions([], {}).baseUrl, "http://127.0.0.1:1234");
});

test("legal domain asset evaluator accepts current shell asset versions", async () => {
  const { evaluateLegalDomainAssetSnapshot } = await loadSmokeModule();
  const expected = { stylesVersion: "styles-abc123", bundleVersion: "shell-def456" };
  const result = evaluateLegalDomainAssetSnapshot({
    htmlStatus: 200,
    stylesStatus: 200,
    bundleStatus: 200,
    referencesExpectedStyles: true,
    referencesExpectedBundle: true,
    referencesStaleStyles: false,
    referencesStaleBundle: false
  }, expected);
  assert.deepEqual(result, { ok: true, failures: [] });
});

test("legal domain asset evaluator rejects stale domain HTML references", async () => {
  const { evaluateLegalDomainAssetSnapshot } = await loadSmokeModule();
  const expected = { stylesVersion: "styles-new", bundleVersion: "shell-new" };
  const result = evaluateLegalDomainAssetSnapshot({
    htmlStatus: 200,
    stylesStatus: 200,
    bundleStatus: 200,
    referencesExpectedStyles: true,
    referencesExpectedBundle: false,
    referencesStaleStyles: false,
    referencesStaleBundle: true
  }, expected);
  assert.equal(result.ok, false);
  assert.match(result.failures.join("\n"), /frontend-shell-bundle\.js\?v=shell-new/);
  assert.match(result.failures.join("\n"), /stale frontend shell bundle/);
});

test("legal domain UI evaluator requires icon-only PDF export affordance", async () => {
  const { evaluateLegalDomainUiSnapshot } = await loadSmokeModule();
  const result = evaluateLegalDomainUiSnapshot({
    legalViewVisible: true,
    qaPanelFound: true,
    readerPanelFound: true,
    questionInputFound: true,
    submitButtonFound: true,
    pdfButtonCount: 2,
    pdfIconCount: 1,
    pdfButtonsWithOldText: 1
  });
  assert.equal(result.ok, false);
  assert.match(result.failures.join("\n"), /PDF export icons 1 do not match buttons 2/);
  assert.match(result.failures.join("\n"), /legacy text/);
});
