const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { createStateStore, normalizeStateForWrite } = require("../storage/state/state-store.js");
const { createSourceContentStore } = require("../storage/source/source-content-store.js");
const { createEntryContentStore } = require("../entry/entry-content-store.js");

test("state store normalizes source timestamps to ISO", () => {
  const state = normalizeStateForWrite({
    schemaVersion: "editable-company-taxonomy-v1",
    entries: [],
    drafts: [],
    sources: [{
      id: "src1",
      title: "来源",
      createdAt: "2026/6/22 14:17:39",
      updatedAt: "2026-06-22 15:01:41",
      syncedAt: "2026/6/22 16:02:03",
      ignoredAt: "2026/6/22 17:03:04"
    }],
    pipeline: []
  });

  assert.equal(state.sources[0].createdAt, "2026-06-22T06:17:39.000Z");
  assert.equal(state.sources[0].updatedAt, "2026-06-22T07:01:41.000Z");
  assert.equal(state.sources[0].syncedAt, "2026-06-22T08:02:03.000Z");
  assert.equal(state.sources[0].ignoredAt, "2026-06-22T09:03:04.000Z");
});

test("state store can stream all audit events and mirror new events", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "wiki-audit-store-"));
  const mirrored = [];
  let seq = 0;
  const store = createStateStore({
    dataDir: dir,
    stateFile: path.join(dir, "state.json"),
    auditFile: path.join(dir, "audit-log.jsonl"),
    id: (prefix) => `${prefix}_${++seq}`,
    afterAudit: async (event) => mirrored.push(event)
  });

  await store.ensureDataDir();
  await store.appendAuditEvent("model.token_usage", { totalTokens: 10 });
  await store.appendAuditEvent("wiki.search.text", { query: "abc" });

  const allEvents = await store.readAuditEvents(0);
  assert.equal(allEvents.length, 3);
  assert.equal(allEvents[0].type, "wiki.search.text");
  assert.equal(mirrored.length, 3);
});

test("state store externalizes large source text to disk while keeping previews", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "wiki-source-content-store-"));
  const store = createStateStore({
    dataDir: dir,
    stateFile: path.join(dir, "state.json"),
    auditFile: path.join(dir, "audit-log.jsonl"),
    id: (prefix) => `${prefix}_1`,
    sourceContentStore: createSourceContentStore({ dataDir: dir }),
    sourceContentInlineMaxChars: 100
  });
  const largeText = "网页正文".repeat(300);

  await store.writeState({
    schemaVersion: "editable-company-taxonomy-v1",
    entries: [],
    drafts: [],
    pipeline: [],
    sources: [{
      id: "source_1",
      title: "来源",
      parsedText: largeText,
      extractedMarkdown: largeText,
      publicPages: [{
        title: "网页",
        rawText: largeText,
        rawMarkdown: largeText,
        searchSummary: "摘要"
      }]
    }]
  });

  const state = JSON.parse(await fs.readFile(path.join(dir, "state.json"), "utf8"));
  const source = state.sources[0];
  assert.equal(source.parsedText.length, 500);
  assert.ok(source.parsedTextRef);
  assert.ok(source.extractedMarkdownRef);
  assert.equal(source.publicPages[0].rawText.length, 500);
  assert.ok(source.publicPages[0].rawTextRef);
  assert.ok(source.publicPages[0].rawMarkdownRef);

  const fullParsedText = await fs.readFile(path.join(dir, source.parsedTextRef), "utf8");
  const fullRawText = await fs.readFile(path.join(dir, source.publicPages[0].rawTextRef), "utf8");
  assert.equal(fullParsedText, largeText);
  assert.equal(fullRawText, largeText);
});

test("state store externalizes large industry markdown entry body", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "wiki-entry-content-store-"));
  const store = createStateStore({
    dataDir: dir,
    stateFile: path.join(dir, "state.json"),
    auditFile: path.join(dir, "audit-log.jsonl"),
    id: (prefix) => `${prefix}_1`,
    entryContentStore: createEntryContentStore({ dataDir: dir })
  });
  const report = "# 摘要\n\n行业报告正文。\n\n".repeat(500);

  await store.writeState({
    schemaVersion: "editable-company-taxonomy-v1",
    entries: [{
      id: "entry_industry_1",
      title: "行业报告",
      type: "行业",
      renderMode: "markdown",
      companyIntro: report
    }],
    drafts: [],
    pipeline: [],
    sources: []
  });

  const state = JSON.parse(await fs.readFile(path.join(dir, "state.json"), "utf8"));
  const entry = state.entries[0];
  assert.equal(entry.companyIntro, undefined);
  assert.equal(entry.companyIntroPreview, report.slice(0, 4000));
  assert.ok(entry.companyIntroRef);
  const stored = await fs.readFile(path.join(dir, entry.companyIntroRef), "utf8");
  assert.equal(stored, report);
});

test("state store externalizes large speed markdown entry bodies", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "wiki-speed-entry-content-store-"));
  const store = createStateStore({
    dataDir: dir,
    stateFile: path.join(dir, "state.json"),
    auditFile: path.join(dir, "audit-log.jsonl"),
    id: (prefix) => `${prefix}_1`,
    entryContentStore: createEntryContentStore({ dataDir: dir })
  });
  const report = "# 摘要\n\n本周投融资速递正文。\n\n".repeat(500);

  await store.writeState({
    schemaVersion: "editable-company-taxonomy-v1",
    entries: [{
      id: "entry_speed_1",
      title: "本周投融资速递",
      type: "速递",
      renderMode: "markdown",
      companyIntro: report
    }],
    drafts: [],
    pipeline: [],
    sources: []
  });

  const state = JSON.parse(await fs.readFile(path.join(dir, "state.json"), "utf8"));
  const entry = state.entries[0];
  assert.equal(entry.companyIntro, undefined);
  assert.equal(entry.companyIntroPreview, report.slice(0, 4000));
  assert.ok(entry.companyIntroRef);
  const stored = await fs.readFile(path.join(dir, entry.companyIntroRef), "utf8");
  assert.equal(stored, report);
});
