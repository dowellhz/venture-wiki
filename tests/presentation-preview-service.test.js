"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");

const { Result } = require("../shared/result.js");
const {
  createPresentationPreviewService
} = require("../report/pptx/presentation-preview-service.js");
const {
  naturalPageOrder
} = require("../report/pptx/presentation-libreoffice-preview-converter.js");
const {
  createPresentationBaselineFixtures
} = require("./helpers/presentation-baseline-fixtures.js");

test("presentation preview service writes review artifacts after both quality gates pass", async () => {
  const writes = [];
  const directories = [];
  const fixture = createPresentationBaselineFixtures().aiMonthly;
  const passed = {
    ok: true,
    status: "passed",
    issues: [],
    blockingIssues: [],
    pageReports: [],
    metrics: { slideCount: fixture.slides.length }
  };
  const service = createPresentationPreviewService({
    fs: {
      mkdir: async (value) => directories.push(value),
      writeFile: async (value, content) => writes.push({ path: value, content })
    },
    renderer: { render: async () => Buffer.from("PK preview") },
    qualityGate: {
      inspectPlan: () => Result.ok({ report: passed }),
      inspectRendered: async () => Result.ok({ report: passed })
    },
    convertToPng: async ({ outputDir, fixtureName }) => (
      fixture.slides.map((_slide, index) => path.join(outputDir, `${fixtureName}-page-${index + 1}.png`))
    ),
    now: () => "2026-08-03T08:00:00.000Z"
  });

  const result = await service.generate({
    fixtures: { aiMonthly: fixture },
    outputDir: "/tmp/presentation-preview",
    requirePng: true
  });

  assert.equal(result.ok, true);
  assert.equal(result.manifest.fixtureCount, 1);
  assert.equal(result.manifest.reports[0].pngPaths.length, fixture.slides.length);
  assert.ok(directories.some((value) => value.endsWith("aiMonthly")));
  assert.ok(writes.some((item) => item.path.endsWith("aiMonthly.pptx")));
  assert.ok(writes.some((item) => item.path.endsWith("report.json")));
  assert.ok(writes.some((item) => item.path.endsWith("manifest.json")));
});

test("presentation preview service keeps PNG optional locally and required in CI", async () => {
  const fixture = createPresentationBaselineFixtures().aiMonthly;
  const createService = () => createPresentationPreviewService({
    fs: { mkdir: async () => {}, writeFile: async () => {} },
    renderer: { render: async () => Buffer.from("PK preview") },
    qualityGate: {
      inspectPlan: () => Result.ok({ report: { ok: true } }),
      inspectRendered: async () => Result.ok({ report: { ok: true } })
    }
  });

  const local = await createService().generate({ fixtures: { fixture }, outputDir: "/tmp/preview" });
  const ci = await createService().generate({ fixtures: { fixture }, outputDir: "/tmp/preview", requirePng: true });

  assert.equal(local.ok, true);
  assert.equal(local.manifest.reports[0].pngPaths.length, 0);
  assert.equal(ci.ok, false);
  assert.match(ci.error, /converter unavailable/);
});

test("presentation preview pages use natural numeric ordering", () => {
  const files = ["deck-page-10.png", "deck-page-2.png", "deck-page-1.png"];

  assert.deepEqual(files.sort(naturalPageOrder), [
    "deck-page-1.png",
    "deck-page-2.png",
    "deck-page-10.png"
  ]);
});
