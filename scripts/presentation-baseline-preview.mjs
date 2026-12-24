#!/usr/bin/env node

import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  createEntryPresentationVcRenderer
} = require("../report/pptx/entry-presentation-vc-renderer.js");
const {
  createLibreOfficePresentationPreviewConverter
} = require("../report/pptx/presentation-libreoffice-preview-converter.js");
const {
  createPresentationPreviewService
} = require("../report/pptx/presentation-preview-service.js");
const {
  createPresentationBaselineFixtures
} = require("../tests/helpers/presentation-baseline-fixtures.js");

export async function runPresentationBaselinePreview(argv = process.argv.slice(2), deps = {}) {
  const options = parseOptions(argv);
  const filesystem = deps.fs || fs;
  const converter = deps.converter || createLibreOfficePresentationPreviewConverter({ fs: filesystem });
  if (options.requirePng) await converter.verify();
  const service = createPresentationPreviewService({
    fs: filesystem,
    renderer: deps.renderer || createEntryPresentationVcRenderer({ healthcareCoverImagePath: "" }),
    qualityGate: deps.qualityGate,
    convertToPng: options.renderPng ? converter.convertToPng : null
  });
  return service.generate({
    fixtures: deps.fixtures || createPresentationBaselineFixtures(),
    outputDir: options.outputDir,
    requirePng: options.requirePng
  });
}

function parseOptions(argv) {
  const outputIndex = argv.indexOf("--output-dir");
  const outputDir = outputIndex >= 0 ? argv[outputIndex + 1] : "presentation-preview";
  const requirePng = argv.includes("--require-png");
  return {
    outputDir: path.resolve(String(outputDir || "presentation-preview")),
    requirePng,
    renderPng: requirePng || argv.includes("--render-png")
  };
}

async function main() {
  const result = await runPresentationBaselinePreview();
  if (!result.ok) throw new Error(result.error);
  process.stdout.write(`${JSON.stringify({
    ok: true,
    fixtureCount: result.manifest.fixtureCount,
    outputDir: path.resolve(parseOptions(process.argv.slice(2)).outputDir)
  })}\n`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    process.stderr.write(`${error?.stack || error}\n`);
    process.exitCode = 1;
  });
}
