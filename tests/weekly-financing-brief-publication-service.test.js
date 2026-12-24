"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const {
  createWeeklyFinancingBriefPublicationService
} = require("../weekly-financing/weekly-financing-brief-publication-service.js");

test("weekly publication service retains and publishes the frozen report in one boundary", async () => {
  const files = new Map([
    ["/repo/out/research-report.md", "# 摘要\n测试公司完成融资。\n# 正文\n内容"],
    ["/repo/out/research-result.json", { ok: true, threadId: "thread_1" }],
    ["/repo/out/digest.json", {
      id: "digest_1",
      generatedAt: "2026-10-05T00:00:00.000Z",
      research: { status: "completed" },
      cnEvents: [],
      overseasEvents: []
    }]
  ]);
  const commits = [];
  const service = createWeeklyFinancingBriefPublicationService({
    store: {
      readCompanyEntryRefs: async () => [],
      readUsCompanyDirectoryRecords: async () => [],
      commitWeeklyFinancingBriefPublication: async (payload) => {
        commits.push(payload);
        return { ok: true, entryRevision: 4 };
      }
    },
    storage: memoryStorage(files),
    rootDir: "/repo",
    durableDeliveryEnabled: () => true,
    now: () => "2026-10-06T00:00:00.000Z"
  });

  const result = await service.publish({
    id: "weekly_cn_financing_brief_2026-09-26_2026-10-02",
    from: "2026-09-26",
    to: "2026-10-02",
    title: "中国融资周报",
    outputDir: "/repo/out"
  });

  assert.equal(result.ok, true);
  assert.equal(commits.length, 1);
  assert.equal(commits[0].draft.status, "草稿");
  assert.equal(commits[0].entry.status, "已发布");
  assert.equal(commits[0].entry.weeklyFinancing.outputDir, "out");
  assert.equal(files.get("/repo/out/digest.json").publication.entryRevision, 4);
  assert.equal(files.get("/repo/out/digest.json").email.status, "queued");
});

function memoryStorage(files) {
  return {
    join: path.join,
    readJson: async (file, fallback) => files.has(file) ? files.get(file) : fallback,
    readText: async (file, fallback) => files.has(file) ? files.get(file) : fallback,
    writeJson: async (file, value) => files.set(file, value)
  };
}
