"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const repoRoot = path.join(__dirname, "..");

test("presentation public module has no dependency on Entry or report implementations", () => {
  const moduleDir = path.join(repoRoot, "presentation");
  const sources = fs.readdirSync(moduleDir)
    .filter((name) => name.endsWith(".js"))
    .map((name) => ({ name, source: fs.readFileSync(path.join(moduleDir, name), "utf8") }));

  for (const { name, source } of sources) {
    assert.doesNotMatch(source, /require\(["'][^"']*report\//, `${name} imports report code`);
    assert.doesNotMatch(source, /entry-presentation/i, `${name} contains Entry-specific behavior`);
    assert.doesNotMatch(source, /process\.env/, `${name} reads runtime configuration directly`);
  }
});

test("API composition queues PPT work without loading model or renderer implementations", () => {
  const source = fs.readFileSync(
    path.join(repoRoot, "server", "server-connector-api-services.js"),
    "utf8"
  );

  assert.match(source, /createEntryPresentationJobService/);
  assert.doesNotMatch(source, /createEntryPresentationService/);
  assert.doesNotMatch(source, /createEntryPresentationAiPlanService/);
  assert.doesNotMatch(source, /createEntryPresentationPresentonRenderer/);
  assert.doesNotMatch(source, /getPresentationRendererConfig/);
  assert.match(source, /localStore:\s*stateAccess\.isPostgresStorageEnabled\(\)\s*\?\s*null/);
  assert.doesNotMatch(source, /createEntryPdfService\(\{\s*readState:/);
});

test("preview generation calls the same public presentation facade as the worker", () => {
  const preview = fs.readFileSync(
    path.join(repoRoot, "report", "pptx", "presentation-preview-service.js"),
    "utf8"
  );
  const worker = fs.readFileSync(
    path.join(repoRoot, "scripts", "entry-presentation-worker-runtime.js"),
    "utf8"
  );

  assert.match(preview, /createPresentationModule/);
  assert.match(preview, /presentation\.generatePresentation/);
  assert.match(worker, /createPresentationModule/);
  assert.match(worker, /generationService:\s*presentationModule/);
});
