const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

test("full-state fallback audit checker counts state fallback events by type and scope", async () => {
  const {
    analyzeAuditText
  } = await import("../scripts/check-full-state-fallback-audit.mjs");
  const text = [
    JSON.stringify({ at: "2026-07-07T10:00:00.000Z", type: "state.full_state_read_fallback", detail: { scope: "api.entries.detail" } }),
    JSON.stringify({ at: "2026-07-07T10:01:00.000Z", type: "state.full_state_write_fallback", detail: { scope: "entry.version.record.write" } }),
    JSON.stringify({ at: "2026-07-07T10:02:00.000Z", type: "materials.ingest.full_state_write", detail: { scope: "materials.ingest" } }),
    JSON.stringify({ at: "2026-07-07T10:03:00.000Z", type: "model.token_usage", detail: {} }),
    "not json"
  ].join("\n");

  const result = analyzeAuditText(text, {
    nowMs: Date.parse("2026-07-07T12:00:00.000Z"),
    hours: 24
  });

  assert.equal(result.ok, false);
  assert.equal(result.stateReadFallback, 1);
  assert.equal(result.stateWriteFallback, 1);
  assert.equal(result.fullStateEvents, 3);
  assert.equal(result.invalidLines, 1);
  assert.equal(result.byType["state.full_state_read_fallback"], 1);
  assert.equal(result.byType["state.full_state_write_fallback"], 1);
  assert.equal(result.byType["materials.ingest.full_state_write"], 1);
  assert.equal(result.byScope["api.entries.detail"], 1);
  assert.equal(result.byScope["entry.version.record.write"], 1);
  assert.equal(result.latestAt, "2026-07-07T10:02:00.000Z");
});

test("full-state fallback audit checker passes when state fallback is zero in window", async () => {
  const {
    analyzeAuditText
  } = await import("../scripts/check-full-state-fallback-audit.mjs");
  const text = [
    JSON.stringify({ at: "2026-07-06T00:00:00.000Z", type: "state.full_state_read_fallback", detail: { scope: "old" } }),
    JSON.stringify({ at: "2026-07-07T10:00:00.000Z", type: "materials.ingest.full_state_write", detail: { scope: "materials.ingest" } })
  ].join("\n");

  const result = analyzeAuditText(text, {
    since: "2026-07-07T00:00:00.000Z",
    until: "2026-07-07T23:59:59.000Z"
  });

  assert.equal(result.ok, true);
  assert.equal(result.stateReadFallback, 0);
  assert.equal(result.stateWriteFallback, 0);
  assert.equal(result.fullStateEvents, 1);
  assert.equal(result.byType["materials.ingest.full_state_write"], 1);
});

test("full-state fallback audit checker reads audit file with default 24h window", async () => {
  const {
    analyzeFullStateFallbackAudit
  } = await import("../scripts/check-full-state-fallback-audit.mjs");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "wiki-full-state-audit-"));
  const file = path.join(dir, "audit-log.jsonl");
  await fs.writeFile(file, [
    JSON.stringify({ at: "2026-07-06T10:00:00.000Z", type: "state.full_state_write_fallback", detail: { scope: "old" } }),
    JSON.stringify({ at: "2026-07-07T10:00:00.000Z", type: "state.full_state_read_fallback", detail: { scope: "feishu.child.read" } })
  ].join("\n"));

  const result = await analyzeFullStateFallbackAudit({
    file,
    nowMs: Date.parse("2026-07-07T12:00:00.000Z"),
    hours: 24
  });

  assert.equal(result.ok, false);
  assert.equal(result.stateReadFallback, 1);
  assert.equal(result.stateWriteFallback, 0);
  assert.equal(result.byScope["feishu.child.read"], 1);
});

test("full-state fallback audit checker parses cli options", async () => {
  const {
    parseArgs
  } = await import("../scripts/check-full-state-fallback-audit.mjs");

  const options = parseArgs([
    "--file", "/tmp/audit.jsonl",
    "--since", "2026-07-07T00:00:00.000Z",
    "--until", "2026-07-08T00:00:00.000Z",
    "--no-fail"
  ], {});

  assert.equal(options.file, "/tmp/audit.jsonl");
  assert.equal(options.since, "2026-07-07T00:00:00.000Z");
  assert.equal(options.until, "2026-07-08T00:00:00.000Z");
  assert.equal(options.failOnStateFallback, false);
});
