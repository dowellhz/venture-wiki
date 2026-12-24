const assert = require("node:assert/strict");
const test = require("node:test");
const {
  buildIngestProgressEvent,
  canTransitionIngestStage,
  normalizeIngestStage
} = require("../ingest/ingest-state-machine.js");

test("ingest state machine normalizes legacy stage aliases", () => {
  assert.equal(normalizeIngestStage("public-enrichment"), "enrich");
  assert.equal(normalizeIngestStage("ai-analysis"), "analyze");
  assert.equal(normalizeIngestStage("archive-vector"), "archive");
  assert.equal(normalizeIngestStage("write-review"), "review");
});

test("ingest state machine validates forward-only transitions", () => {
  assert.equal(canTransitionIngestStage("prepare", "enrich"), true);
  assert.equal(canTransitionIngestStage("analyze", "prepare"), false);
  assert.equal(canTransitionIngestStage("review", "failed"), true);
  assert.equal(canTransitionIngestStage("publish", "review"), false);
});

test("ingest progress event carries normalized stage metadata", () => {
  const event = buildIngestProgressEvent("public-enrichment", {
    message: "检索中",
    updatedAt: "2026-06-28T00:00:00.000Z"
  });

  assert.equal(event.stage, "enrich");
  assert.equal(event.stageIndex, 2);
  assert.equal(event.status, "running");
  assert.equal(event.updatedAt, "2026-06-28T00:00:00.000Z");
  assert.equal(event.message, "检索中");
});

test("ingest state machine covers every legacy alias and unknown input", () => {
  const aliases = {
    queued: "intake",
    "company-research-plan": "enrich",
    "company-field-analysis": "analyze",
    "draft-build": "analyze",
    "markdown-entry": "analyze",
    "markdown-extract": "prepare",
    "markdown-polish": "analyze",
    "markdown-summary": "analyze"
  };
  for (const [input, expected] of Object.entries(aliases)) {
    assert.equal(normalizeIngestStage(input), expected);
  }
  assert.equal(normalizeIngestStage("unknown"), "intake");
  assert.equal(normalizeIngestStage(null), "intake");
  assert.equal(normalizeIngestStage(" publish "), "publish");
});

test("ingest state machine covers stable terminal failed and fallback transitions", () => {
  assert.equal(canTransitionIngestStage("prepare", "prepare"), true);
  assert.equal(canTransitionIngestStage("failed", "publish"), false);
  assert.equal(canTransitionIngestStage("publish", "publish"), true);
  assert.equal(canTransitionIngestStage("unknown", "prepare"), true);
  assert.equal(canTransitionIngestStage("review", "unknown"), false);
});

test("ingest failed progress defaults status and timestamp while preserving custom patch", () => {
  const before = Date.now();
  const failed = buildIngestProgressEvent("failed", { message: "boom", stage: "ignored", stageIndex: 99 });
  assert.equal(failed.stage, "failed");
  assert.equal(failed.stageIndex, 7);
  assert.equal(failed.status, "failed");
  assert(Date.parse(failed.updatedAt) >= before);
  const custom = buildIngestProgressEvent("review", { status: "success", updatedAt: "fixed" });
  assert.equal(custom.status, "success");
  assert.equal(custom.updatedAt, "fixed");
});
