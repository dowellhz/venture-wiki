"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createIndustrySectionRepairService } = require("../entry/industry-section-repair-service.js");
const { templates } = require("../shared/shared-config.js");
const { sourceRecordVersion } = require("../shared/source-record-version.js");
const markdown = templates.行业.map(title => `## ${title}\n${title}正文`).join("\n\n");
function fixture(extra = {}) {
  const entry = { id: "e", type: "行业", entryRevision: 3, sourceIds: ["s"], status: "已发布", summary: "keep", sections: {} };
  const source = { id: "s", parsedText: markdown };
  const writes = [];
  const deps = {
    readEntry: async () => structuredClone(entry), readSource: async () => structuredClone(source),
    sourceContentStore: { readContent: async () => markdown, writeContent: async () => ({ ref: "immutable", bytes: Buffer.byteLength(markdown) }) },
    writeSource: async next => { writes.push("source"); next.lintSourceVersion = sourceRecordVersion(next); Object.assign(source, next); },
    writeEntry: async (next, options) => { writes.push([next, options]); next.entryRevision += 1; Object.assign(entry, next); },
    now: () => "2026-09-30T00:00:00.000Z", ...extra
  };
  return { entry, source, writes, service: createIndustrySectionRepairService(deps) };
}
const command = { entryId: "e", sourceId: "s", apply: true };

test("preview reads only specified target and never writes", async () => {
  const { service, writes } = fixture();
  const result = await service.repair({ ...command, apply: false });
  assert.equal(result.ok, true); assert.equal(result.applied, false); assert.equal(result.sectionCount, 9);
  assert.deepEqual(writes, []);
});
test("inline repair binds entry and source versions, preserves status, and repeat is a no-op", async () => {
  const { service, entry, source, writes } = fixture();
  const version = sourceRecordVersion(source);
  const result = await service.repair(command);
  assert.equal(result.applied, true); assert.equal(result.entryRevision, 4);
  assert.equal(entry.status, "已发布"); assert.equal(entry.summary, "keep");
  assert.deepEqual(writes[0][1], { expectedSourceVersions: [{ id: "s", version }] });
  assert.equal((await service.repair(command)).applied, false);
  assert.equal(writes.length, 1); assert.equal(entry.versions.length, 1);
});
test("external bytes become an immutable source before conditional entry commit", async () => {
  const { service, source, writes } = fixture();
  source.parsedText = "preview"; source.parsedTextRef = "legacy";
  assert.equal((await service.repair(command)).applied, true);
  assert.equal(writes[0], "source");
  assert.equal(source.parsedTextRef, "immutable");
  assert.equal(writes[1][1].expectedSourceVersions[0].version, sourceRecordVersion(source));
});
test("entry conflict retains adopted source and does not claim success", async () => {
  const { service, source, entry } = fixture({ writeEntry: async () => { throw Object.assign(new Error("changed"), { code: "LINT_REPAIR_INPUT_CONFLICT" }); } });
  source.parsedTextRef = "legacy";
  const result = await service.repair(command);
  assert.equal(result.ok, false); assert.equal(result.code, "LINT_REPAIR_INPUT_CONFLICT");
  assert.equal(result.retainedSourceRef, "immutable"); assert.equal(source.parsedTextRef, "immutable");
  assert.deepEqual(entry.sections, {});
});
test("source conflict prevents entry commit and exposes the preserved object", async () => {
  const { service, source, writes } = fixture({ writeSource: async () => { throw Object.assign(new Error("source changed"), { code: "LINT_SOURCE_INPUT_CONFLICT" }); } });
  source.parsedTextRef = "legacy";
  const result = await service.repair(command);
  assert.equal(result.code, "LINT_SOURCE_INPUT_CONFLICT"); assert.equal(result.retainedSourceRef, "immutable");
  assert.deepEqual(writes, []);
});
test("missing or corrupt external body never falls back to inline preview", async () => {
  const { service, source, writes } = fixture({ sourceContentStore: { readContent: async () => { throw Object.assign(new Error("corrupt"), { code: "SOURCE_CONTENT_HASH_MISMATCH" }); } } });
  source.parsedTextRef = "corrupt";
  assert.equal((await service.repair(command)).code, "SOURCE_CONTENT_HASH_MISMATCH");
  assert.deepEqual(writes, []);
});
test("wrong source, wrong type, incomplete body, and missing revision stop without writes", async () => {
  for (const mutate of [f => { f.entry.sourceIds = []; }, f => { f.entry.type = "公司"; }, f => { delete f.entry.entryRevision; },
    f => { f.source.parsedTextTruncated = true; }, f => { f.source.parsedText = "## 行业定义\nonly one"; }]) {
    const f = fixture(); mutate(f);
    assert.equal((await f.service.repair(command)).ok, false); assert.deepEqual(f.writes, []);
  }
});


test("database verification refuses non-isolated schemas before fixture writes", async () => {
  const { verifyIndustrySectionRepair } = require("../scripts/verification/industry-section-repair.cjs");
  let calls = 0;
  await assert.rejects(verifyIndustrySectionRepair({ query: async () => {
    calls += 1; return { rows: [{ name: "public" }] };
  } }), /isolated schema/);
  assert.equal(calls, 1);
});


test("repair uses canonical report formatting while preserving the original source bytes", async () => {
  const { normalizeReportForStorage } = require("../report/markdown-report-normalization-service.js");
  const f = fixture();
  const original = markdown.replace(/\n\n/g, "\r\n\r\n\r\n") + "\n\n## 参考来源\n[1] https://example.com/one [2] https://example.com/two\n";
  f.source.parsedText = original;
  assert.equal((await f.service.repair(command)).applied, true);
  assert.equal(f.entry.companyIntro, normalizeReportForStorage(original).trim());
  assert.equal(f.source.parsedText, original);
  assert.equal((await f.service.repair(command)).applied, false);
});
