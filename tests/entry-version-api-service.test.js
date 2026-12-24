/* eslint no-unused-vars: 0 -- split scenario files intentionally share a stable fixture preamble */
const test = require("node:test");

const assert = require("node:assert/strict");

const { createEntryVersionApiService } = require("./helpers/entry-version-api-test-service.js");

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

test("entry version create supports compact mutation responses without reading client state", async () => {
  let readClientStateCalls = 0;
  const service = createEntryVersionApiService({
    readClientState: async () => {
      readClientStateCalls += 1;
      return { entries: [] };
    },
    postgresWikiStore: {
      readEntryById: async () => null,
      writeEntryRecord: async () => ({ ok: true }),
      recordEntryVersion: async () => ({ ok: true, id: "v1", versionNo: 1 })
    }
  });

  const result = await service.createEntry({
    responseMode: "compact",
    entry: { id: "entry_smoke_compact", title: "Smoke Fixture compact", type: "公司" }
  });

  assert.deepEqual(result, { ok: true, entryId: "entry_smoke_compact" });
  assert.equal(readClientStateCalls, 0);
});

test("entry version create fails explicitly when repository is unavailable", async () => {
  let readStateCalls = 0;
  let writeStateCalls = 0;
  const service = createEntryVersionApiService({
    readState: async () => {
      readStateCalls += 1;
      throw new Error("full state should not be read");
    },
    writeState: async () => {
      writeStateCalls += 1;
      throw new Error("full state should not be written");
    },
    appendAuditEvent: async () => {},
    postgresWikiStore: null
  });

  const result = await service.createEntry({
    entry: { id: "person_2", title: "李四", type: "人物", summary: "人物摘要" },
    actor: "测试用户"
  });

  assert.equal(result.ok, false);
  assert.equal(result.error, "Entry repository not enabled");
  assert.equal(readStateCalls, 0);
  assert.equal(writeStateCalls, 0);
  assert.deepEqual(result.state.entries, []);
});

test("entry version update refreshes company classification before writing business edits", async () => {
  const entry = {
    id: "company_1",
    title: "测试公司",
    type: "公司",
    status: "已发布",
    summary: "旧摘要",
    sections: {}
  };
  const calls = [];
  const service = createEntryVersionApiService({
    companyDirectoryUpdateService: {
      refreshAfterPatch: async ({ entry: target, patch, actor }) => {
        calls.push({ patch, actor });
        target.directoryCategoryClassification = {
          method: "ai",
          categories: [{ level1: "医疗健康", level2: "创新药", confidence: 0.95 }]
        };
        return { ok: true };
      }
    },
    postgresWikiStore: {
      readEntryById: async () => clone(entry),
      writeEntryRecord: async (next) => {
        Object.assign(entry, clone(next));
        return { ok: true };
      }
    }
  });

  const result = await service.updateEntry({
    entryId: entry.id,
    patch: { summary: "新摘要" },
    actor: "测试用户"
  });

  assert.equal(result.ok, true);
  assert.deepEqual(calls, [{ patch: { summary: "新摘要" }, actor: "测试用户" }]);
  assert.equal(entry.directoryCategoryClassification.categories[0].level2, "创新药");
});

test("entry version compare uses repository entry without full state read", async () => {
  const entry = {
    id: "entry_compare",
    title: "蓝海储能",
    type: "公司",
    status: "已发布",
    summary: "当前摘要",
    sections: { 核心业务: "当前业务" },
    currentVersionId: "version_current",
    currentVersionNo: 3
  };
  let readStateCalls = 0;
  const service = createEntryVersionApiService({
    readState: async () => {
      readStateCalls += 1;
      throw new Error("full state should not be read");
    },
    writeState: async () => {
      throw new Error("full state should not be written");
    },
    appendAuditEvent: async () => {},
    postgresWikiStore: {
      getEntryVersion: async (versionId) => versionId === "version_old"
        ? {
            id: "version_old",
            entryId: entry.id,
            versionNo: 2,
            snapshot: { title: entry.title, type: entry.type, summary: "历史摘要", sections: { 核心业务: "历史业务" } }
          }
        : null,
      readEntryById: async (entryId) => entryId === entry.id ? clone(entry) : null
    }
  });

  const result = await service.compareEntryVersion("version_old");

  assert.equal(result.ok, true);
  assert.equal(readStateCalls, 0);
  assert.equal(result.currentVersionId, "version_current");
  assert.equal(result.currentVersionNo, 3);
  assert.equal(result.diff.previousVersionNo, 2);
});

test("entry version field restore can use repository entry without full state read", async () => {
  const entry = {
    id: "entry_2",
    title: "具身智能",
    type: "行业",
    status: "已发布",
    summary: "当前摘要",
    sections: {},
    updatedAt: "2026-01-01T00:00:00.000Z"
  };
  let readStateCalls = 0;
  const service = createEntryVersionApiService({
    readState: async () => {
      readStateCalls += 1;
      throw new Error("full state should not be read");
    },
    writeState: async () => {
      throw new Error("full state should not be written");
    },
    appendAuditEvent: async () => {},
    readClientState: async () => ({ entries: [clone(entry)], sources: [], drafts: [], pipeline: [] }),
    postgresWikiStore: {
      getEntryVersion: async (versionId) => versionId === "version_old"
        ? {
            id: "version_old",
            entryId: entry.id,
            versionNo: 3,
            snapshot: { title: entry.title, type: entry.type, summary: "历史摘要", sections: {} }
          }
        : null,
      readEntryById: async (entryId) => entryId === entry.id ? clone(entry) : null,
      writeEntryRecord: async (nextEntry) => {
        Object.assign(entry, clone(nextEntry));
        return { ok: true };
      },
      recordEntryVersion: async () => ({ ok: true, id: "version_004", versionNo: 4 })
    }
  });

  const result = await service.restoreEntryVersionField({
    versionId: "version_old",
    field: { kind: "summary" },
    actor: "测试用户"
  });

  assert.equal(result.ok, true);
  assert.equal(readStateCalls, 0);
  assert.equal(entry.summary, "历史摘要");
  assert.equal(entry.currentVersionId, "version_004");
  assert.equal(entry.currentVersionNo, 4);
  assert.equal(result.state.entries[0].summary, "历史摘要");
});

test("entry version API reports unavailable and missing read operations", async () => {
  const unavailable = createEntryVersionApiService({ postgresWikiStore: null });
  assert.match((await unavailable.updateEntry({ entryId: "e" })).error, /not enabled/);
  assert.match((await unavailable.listEntryVersions("e")).error, /未启用/);
  assert.match((await unavailable.getEntryVersion("v")).error, /未启用/);
  assert.match((await unavailable.compareEntryVersion("v")).error, /未启用/);
  assert.match((await unavailable.restoreEntryVersion({ versionId: "v" })).error, /未启用/);
  assert.match((await unavailable.restoreEntryVersionField({ versionId: "v" })).error, /未启用/);

  const missing = createEntryVersionApiService({ postgresWikiStore: {
    readEntryById: async () => null, writeEntryRecord: async () => ({ ok: true }),
    listEntryVersions: async () => ({ versions: [] }), getEntryVersion: async () => null
  } });
  assert.match((await missing.updateEntry({ entryId: "missing" })).error, /not found/i);
  assert.deepEqual(await missing.listEntryVersions("e", { limit: 2 }), { ok: true, versions: [] });
  assert.match((await missing.getEntryVersion("v")).error, /not found/i);
  assert.match((await missing.compareEntryVersion("v")).error, /not found/i);
  assert.match((await missing.restoreEntryVersion({ versionId: "v" })).error, /not found/i);
  assert.match((await missing.restoreEntryVersionField({ versionId: "v" })).error, /not found/i);
});

test("entry version create validates identity, duplicates and repository write failures", async () => {
  let service = createEntryVersionApiService({ postgresWikiStore: { readEntryById: async () => null, writeEntryRecord: async () => ({ ok: true }) } });
  assert.match((await service.createEntry({ entry: { title: "No id", type: "公司" } })).error, /required/);
  service = createEntryVersionApiService({ postgresWikiStore: { readEntryById: async () => ({ id: "e" }), writeEntryRecord: async () => ({ ok: true }) } });
  assert.match((await service.createEntry({ entry: { id: "e", title: "Acme", type: "公司" } })).error, /already exists/);
  service = createEntryVersionApiService({ postgresWikiStore: { readEntryById: async () => null, writeEntryRecord: async () => ({ ok: false, error: "write down" }) } });
  assert.equal((await service.createEntry({ entry: { id: "e", title: "Acme", type: "公司" } })).error, "write down");
});

test("entry version full restore applies historical snapshot and records a new version", async () => {
  const entry = {
    id: "e",
    title: "Current",
    type: "公司",
    createdAt: "created",
    ingestedAt: "ingested",
    sourceIds: ["current"],
    versions: [],
    directoryCategoryClassification: {
      method: "ai",
      categories: [{ level1: "AI 与智能化", level2: "AI 应用" }]
    }
  };
  const version = {
    id: "v1", entryId: "e", versionNo: 1,
    snapshot: {
      title: "Historical",
      type: "公司",
      status: "已发布",
      summary: "old",
      companyIntro: "intro",
      sections: { CEO: "Alice" },
      sourceIds: ["old"],
      companyAliases: ["Alias"],
      tags: ["tag"],
      directoryCategoryClassification: {
        method: "ai",
        categories: [{ level1: "AI 与智能化", level2: "大模型" }]
      }
    }
  };
  const service = createEntryVersionApiService({
    appendAuditEvent: async () => {}, readClientState: async () => ({ entries: [entry] }),
    postgresWikiStore: {
      getEntryVersion: async () => version, readEntryById: async () => entry,
      writeEntryRecord: async () => ({ ok: true }), recordEntryVersion: async () => ({ ok: true, id: "v2", versionNo: 2 })
    }
  });
  const result = await service.restoreEntryVersion({ versionId: "v1", actor: "admin" });
  assert.equal(result.ok, true);
  assert.equal(entry.title, "Historical");
  assert.deepEqual(entry.sourceIds, ["old"]);
  assert.equal(entry.directoryCategoryClassification.categories[0].level2, "大模型");
  assert.equal(entry.createdAt, "created");
});

test("entry version update preserves quality rejection and skips version side effects", async () => {
  const calls = [];
  const service = createEntryVersionApiService({
    appendAuditEvent: async () => calls.push("audit"),
    eventBus: { emit: async () => calls.push("event") },
    postgresWikiStore: {
      readEntryById: async () => ({ id: "industry_1", title: "报告", type: "行业", status: "已发布" }),
      writeEntryRecord: async () => ({
        ok: false,
        code: "REPORT_QUALITY_REJECTED",
        error: "行业研究报告质量不足：缺少尽调栏目：技术证据矩阵",
        quality: { ok: false, reason: "缺少尽调栏目：技术证据矩阵" }
      }),
      commitVersionedEntryMutation: async () => ({
        ok: false,
        code: "REPORT_QUALITY_REJECTED",
        error: "行业研究报告质量不足：缺少尽调栏目：技术证据矩阵",
        quality: { ok: false, reason: "缺少尽调栏目：技术证据矩阵" }
      }),
      recordEntryVersionAndUpdatePointer: async () => {
        calls.push("version");
        return { ok: true };
      }
    }
  });

  const result = await service.updateEntry({
    entryId: "industry_1",
    patch: { companyIntro: "# 不完整报告" }
  });

  assert.equal(result.ok, false);
  assert.equal(result.code, "REPORT_QUALITY_REJECTED");
  assert.match(result.error, /技术证据矩阵/);
  assert.deepEqual(calls, []);
});
