"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { Result } = require("../shared/result.js");
const {
  createPresentationModule,
  createPresentationQualityGateService,
  createPresentationRendererGateway,
  inspectPptxBuffer,
  inspectPresentationOoxmlGeometry
} = require("../presentation/index.js");

test("presentation public facade composes one callable generation module", async () => {
  const qualityGate = {
    inspectPlan: () => Result.ok({ report: passedReport() }),
    inspectRendered: async () => Result.ok({ report: passedReport() })
  };
  const presentation = createPresentationModule({
    fallbackRenderer: { render: async () => Buffer.from("pptx") },
    fallbackName: "native",
    inspect: () => Result.ok({ bytes: 4, slideCount: 2 }),
    qualityGate
  });

  const result = await presentation.generatePresentation({
    plan: {
      slides: [
        { slideId: "slide-0000000000000001", kind: "cover", title: "封面" },
        { slideId: "slide-0000000000000002", kind: "bullets", title: "结论" }
      ]
    },
    planningMode: "external-caller"
  });

  assert.equal(result.ok, true);
  assert.equal(result.renderer, "native");
  assert.equal(result.planningMode, "external-caller");
  assert.equal(Object.isFrozen(presentation), true);
});

test("presentation public renderer gateway falls back with an observable warning", async () => {
  let fallbackCalls = 0;
  const gateway = createPresentationRendererGateway({
    primary: {
      isEnabled: () => true,
      render: async () => Result.fail("upstream unavailable")
    },
    fallback: {
      render: async () => {
        fallbackCalls += 1;
        return Buffer.from("fallback-pptx");
      }
    },
    primaryName: "remote",
    fallbackName: "native"
  });

  const result = await gateway.render({ slides: [] });

  assert.equal(result.ok, true);
  assert.equal(result.renderer, "native");
  assert.equal(result.buffer.toString(), "fallback-pptx");
  assert.equal(result.warning, "remote 自动回退：upstream unavailable");
  assert.equal(fallbackCalls, 1);
});

test("presentation public renderer gateway accepts a successful structured primary result", async () => {
  let fallbackCalls = 0;
  const gateway = createPresentationRendererGateway({
    primary: {
      isEnabled: () => true,
      render: async () => Result.ok({ buffer: Buffer.from("primary-pptx"), editPath: "/deck/1" })
    },
    fallback: {
      render: async () => {
        fallbackCalls += 1;
        return Buffer.from("fallback-pptx");
      }
    },
    primaryName: "remote",
    fallbackName: "native"
  });

  const result = await gateway.render({ slides: [] });

  assert.equal(result.ok, true);
  assert.equal(result.renderer, "remote");
  assert.equal(result.buffer.toString(), "primary-pptx");
  assert.equal(result.editPath, "/deck/1");
  assert.equal(fallbackCalls, 0);
});

test("presentation public PPTX inspector validates OOXML members and slide count", () => {
  const source = [
    "PK",
    "[Content_Types].xml",
    "_rels/.rels",
    "ppt/presentation.xml",
    "ppt/slides/slide1.xml",
    "ppt/slides/slide2.xml"
  ].join("\n");
  const buffer = Buffer.concat([Buffer.from(source, "latin1"), Buffer.alloc(10_000)]);

  const result = inspectPptxBuffer(buffer, { expectedSlideCount: 2 });

  assert.equal(result.ok, true);
  assert.equal(result.slideCount, 2);
  assert.equal(result.bytes, buffer.length);
});

test("presentation public quality gate coordinates injected domain inspectors", async () => {
  const reports = [];
  const gate = createPresentationQualityGateService({
    inspectGrounding: async (_buffer, _plan, context) => Result.ok({ context }),
    inspectGeometry: async () => {
      throw new Error("geometry unavailable");
    },
    createReport: (input) => {
      reports.push(input);
      return Result.ok({ report: { ok: input.geometry?.ok !== false, phase: input.phase } });
    },
    now: () => 130
  });

  const preflight = gate.inspectPlan({ slides: [] }, { attempt: 2 });
  const rendered = await gate.inspectRendered({ slides: [] }, {
    buffer: Buffer.from("pptx"),
    inspection: Result.ok({ bytes: 4, slideCount: 2 }),
    renderer: "native",
    startedAt: 100
  });

  assert.equal(preflight.ok, true);
  assert.equal(rendered.ok, true);
  assert.equal(rendered.report.ok, false);
  assert.equal(reports[0].phase, "pre_render");
  assert.equal(reports[0].attempt, 2);
  assert.equal(reports[1].grounding.context.renderer, "native");
  assert.match(reports[1].geometry.error, /geometry unavailable/);
  assert.equal(reports[1].generationDurationMs, 30);
});

test("legacy PPT infrastructure paths remain compatible during migration", () => {
  const legacyInspector = require("../report/pptx/pptx-render-inspector.js");
  const legacyGateway = require("../report/pptx/entry-presentation-renderer-gateway.js");
  const legacyGeometry = require("../report/pptx/presentation-ooxml-geometry-inspector.js");

  assert.equal(legacyInspector.inspectPptxBuffer, inspectPptxBuffer);
  assert.equal(typeof legacyGateway.createEntryPresentationRendererGateway, "function");
  assert.equal(legacyGeometry.inspectPresentationOoxmlGeometry, inspectPresentationOoxmlGeometry);
});

function passedReport() {
  return { ok: true, status: "passed", issues: [], blockingIssues: [], metrics: {} };
}
