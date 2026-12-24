"use strict";

const path = require("node:path");
const { Result } = require("../../shared/result.js");
const {
  createPresentationPlanBaseline
} = require("./presentation-plan-baseline.js");
const {
  createPresentationModule
} = require("../../presentation/index.js");
const {
  createPresentationQualityGateService
} = require("./presentation-quality-gate-service.js");

function createPresentationPreviewService({
  fs,
  renderer = null,
  presentationModule = null,
  qualityGate = createPresentationQualityGateService(),
  convertToPng = null,
  now = () => new Date().toISOString()
} = {}) {
  if (!fs?.mkdir || !fs?.writeFile) throw new TypeError("presentation preview filesystem required");
  if (!presentationModule?.generatePresentation && !renderer?.render) {
    throw new TypeError("presentation preview renderer required");
  }
  const presentation = presentationModule || createPresentationModule({
    fallbackRenderer: renderer,
    fallbackName: "pptxgenjs",
    qualityGate
  });

  async function generate({ fixtures = {}, outputDir, requirePng = false } = {}) {
    const targetDir = String(outputDir || "").trim();
    if (!targetDir) return Result.fail("presentation preview outputDir required");
    if (!Object.keys(fixtures).length) return Result.fail("presentation preview fixtures required");
    if (requirePng && typeof convertToPng !== "function") {
      return Result.fail("presentation PNG converter unavailable");
    }
    await fs.mkdir(targetDir, { recursive: true });
    const reports = [];
    for (const [fixtureName, plan] of Object.entries(fixtures)) {
      const result = await generateFixture({ fixtureName, plan, outputDir: targetDir, requirePng });
      if (!result.ok) return result;
      reports.push(result.report);
    }
    const manifest = {
      version: 1,
      generatedAt: normalizeGeneratedAt(now()),
      fixtureCount: reports.length,
      reports
    };
    await fs.writeFile(path.join(targetDir, "manifest.json"), jsonBuffer(manifest));
    return Result.ok({ manifest });
  }

  async function generateFixture({ fixtureName, plan, outputDir, requirePng }) {
    const safeName = safeFixtureName(fixtureName);
    if (!safeName) return Result.fail("presentation preview fixture name invalid");
    const generated = await presentation.generatePresentation({
      requestId: `presentation-preview:${safeName}`,
      inputRevision: plan.entryRevision || safeName,
      designVersion: plan.designVersion || plan.styleManifest?.fingerprint || "preview",
      promptVersion: "preview-no-model",
      modelRevision: "deterministic",
      plan,
      planningMode: "preview"
    });
    if (!generated.ok) {
      return Result.fail(generated.error || `presentation preview generation failed: ${safeName}`, {
        plan: generated.plan,
        qualityReport: generated.qualityReport
      });
    }
    const { buffer } = generated;
    const baseline = createPresentationPlanBaseline(plan);
    if (!baseline.ok) return baseline;
    const fixtureDir = path.join(outputDir, safeName);
    const pptxPath = path.join(fixtureDir, `${safeName}.pptx`);
    await fs.mkdir(fixtureDir, { recursive: true });
    await fs.writeFile(pptxPath, buffer);
    const pngPaths = typeof convertToPng === "function"
      ? await convertToPng({ pptxPath, outputDir: fixtureDir, fixtureName: safeName })
      : [];
    if (requirePng && (!Array.isArray(pngPaths) || pngPaths.length !== plan.slides.length)) {
      return Result.fail(`presentation preview PNG count mismatch: ${safeName}`);
    }
    const report = {
      fixtureName: safeName,
      pptxPath: relativeOutputPath(outputDir, pptxPath),
      pngPaths: (pngPaths || []).map((value) => relativeOutputPath(outputDir, value)),
      baseline: baseline.baseline,
      quality: generated.qualityReport
    };
    await fs.writeFile(path.join(fixtureDir, "report.json"), jsonBuffer(report));
    return Result.ok({ report });
  }

  return { generate };
}

function safeFixtureName(value) {
  const name = String(value || "").trim();
  return /^[a-zA-Z0-9_-]{1,80}$/.test(name) ? name : "";
}

function relativeOutputPath(outputDir, value) {
  return path.relative(outputDir, value).split(path.sep).join("/");
}

function jsonBuffer(value) {
  return Buffer.from(`${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function normalizeGeneratedAt(value) {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? String(value || "") : date.toISOString();
}

module.exports = {
  createPresentationPreviewService,
  safeFixtureName
};
