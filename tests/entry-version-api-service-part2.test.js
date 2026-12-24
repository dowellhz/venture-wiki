/* eslint no-unused-vars: 0 -- split scenario files intentionally share a stable fixture preamble */
const test = require("node:test");

const assert = require("node:assert/strict");

const { createEntryVersionApiService } = require("./helpers/entry-version-api-test-service.js");

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

test("entry version create can write repository entry without full state read", async () => {
  let storedEntry = null;
  let readStateCalls = 0;
  const audits = [];
  const domainEvents = [];
  const service = createEntryVersionApiService({
    readState: async () => {
      readStateCalls += 1;
      throw new Error("full state should not be read");
    },
    writeState: async () => {
      throw new Error("full state should not be written");
    },
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    eventBus: {
      emit: async (eventName, payload) => domainEvents.push({ eventName, payload })
    },
    readClientState: async () => ({ entries: storedEntry ? [clone(storedEntry)] : [], sources: [], drafts: [], pipeline: [] }),
    postgresWikiStore: {
      readEntryById: async (entryId) => storedEntry?.id === entryId ? clone(storedEntry) : null,
      writeEntryRecord: async (entry) => {
        storedEntry = clone(entry);
        return { ok: true };
      },
      recordEntryVersion: async () => ({ ok: true, id: "version_new", versionNo: 1 })
    }
  });

  const result = await service.createEntry({
    entry: { id: "person_1", title: "张三", type: "人物", summary: "人物摘要" },
    actor: "测试用户",
    reason: "创建人物"
  });

  assert.equal(result.ok, true);
  assert.equal(readStateCalls, 0);
  assert.equal(storedEntry.id, "person_1");
  assert.equal(storedEntry.status, "草稿");
  assert.equal(storedEntry.currentVersionId, "version_new");
  assert.equal(result.state.entries[0].id, "person_1");
  assert.equal(audits.some((item) => item.type === "entry.create"), true);
  assert.equal(domainEvents[0].eventName, "entry:updated");
  assert.equal(domainEvents[0].payload.entryId, "person_1");
});

test("entry version update can write a single repository entry without full state read", async () => {
  const entry = {
    id: "entry_1",
    title: "蓝海储能",
    type: "公司",
    status: "已发布",
    summary: "旧摘要",
    sections: {},
    updatedAt: "2026-01-01T00:00:00.000Z"
  };
  let readStateCalls = 0;
  const writes = [];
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
      readEntryById: async (entryId) => entryId === entry.id ? clone(entry) : null,
      writeEntryRecord: async (nextEntry) => {
        Object.assign(entry, clone(nextEntry));
        writes.push(clone(nextEntry));
        return { ok: true };
      },
      recordEntryVersion: async () => ({ ok: true, id: "version_001", versionNo: 1 })
    }
  });

  const result = await service.updateEntry({
    entryId: entry.id,
    patch: { summary: "新摘要" },
    actor: "测试用户"
  });

  assert.equal(result.ok, true);
  assert.equal(readStateCalls, 0);
  assert.equal(entry.summary, "新摘要");
  assert.equal(entry.currentVersionId, "version_001");
  assert.equal(entry.currentVersionNo, 1);
  assert.equal(writes.length, 1);
  assert.equal(result.state.entries[0].summary, "新摘要");
});

test("entry version update persists person profile fields", async () => {
  const entry = {
    id: "person_1",
    title: "张三",
    type: "人物",
    status: "已发布",
    summary: "旧摘要",
    companyIntro: "旧公司字段",
    personProfile: { profileText: "旧人物档案" },
    sections: { 人物简介: "旧人物档案" },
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
      readEntryById: async (entryId) => entryId === entry.id ? clone(entry) : null,
      writeEntryRecord: async (nextEntry) => {
        Object.assign(entry, clone(nextEntry));
        return { ok: true };
      },
      recordEntryVersion: async () => ({ ok: true, id: "version_person_1", versionNo: 1 })
    }
  });

  const result = await service.updateEntry({
    entryId: entry.id,
    patch: {
      companyIntro: "",
      personProfile: { profileText: "新人物档案" },
      sections: { 人物简介: "新人物档案" }
    },
    actor: "测试用户"
  });

  assert.equal(result.ok, true);
  assert.equal(readStateCalls, 0);
  assert.equal(entry.companyIntro, "");
  assert.deepEqual(entry.personProfile, { profileText: "新人物档案" });
  assert.equal(entry.sections.人物简介, "新人物档案");
});

test("entry version API returns stored versions and compare repository errors", async () => {
  const version = { id: "v1", entryId: "e1", versionNo: 1, snapshot: {} };
  let service = createEntryVersionApiService({ postgresWikiStore: { getEntryVersion: async () => version } });
  assert.deepEqual(await service.getEntryVersion("v1"), { ok: true, version });
  assert.match((await service.compareEntryVersion("v1")).error, /repository not enabled/i);
  service = createEntryVersionApiService({ postgresWikiStore: { getEntryVersion: async () => version, readEntryById: async () => null } });
  assert.match((await service.compareEntryVersion("v1")).error, /entry not found/i);
});

test("entry version full restore replaces persisted source links instead of merging stale links", async () => {
  const classification = {
    method: "ai",
    categories: [{ level1: "企业服务", level2: "SaaS" }]
  };
  const entry = {
    id: "e",
    title: "Current",
    type: "公司",
    sourceIds: ["old", "polluted"],
    versions: [],
    directoryCategoryClassification: classification
  };
  const calls = [];
  const service = createEntryVersionApiService({
    appendAuditEvent: async () => {},
    postgresWikiStore: {
      getEntryVersion: async () => ({ id: "v1", entryId: "e", versionNo: 1, snapshot: { title: "Historical", type: "公司", sourceIds: ["old"] } }),
      readEntryById: async () => entry,
      writeEntryRecord: async () => ({ ok: true }),
      replaceEntrySourceLinks: async (entryId, sourceIds) => {
        calls.push({ entryId, sourceIds });
        return { ok: true };
      },
      recordEntryVersion: async () => ({ ok: true, id: "v2", versionNo: 2 })
    }
  });

  const result = await service.restoreEntryVersion({ versionId: "v1", actor: "admin" });

  assert.equal(result.ok, true);
  assert.deepEqual(calls, [{ entryId: "e", sourceIds: ["old"] }]);
  assert.deepEqual(entry.sourceIds, ["old"]);
  assert.equal(entry.directoryCategoryClassification, classification);
});

test("entry version field restore validates fields and restores sections and aliases", async () => {
  const entry = { id: "e", title: "Acme", type: "公司", sections: {}, companyAliases: [] };
  const version = { id: "v1", entryId: "e", versionNo: 1, snapshot: { sections: { CEO: "Alice" }, companyAliases: ["Alias"] } };
  const service = createEntryVersionApiService({
    appendAuditEvent: async () => {}, postgresWikiStore: {
      getEntryVersion: async () => version, readEntryById: async () => entry,
      writeEntryRecord: async () => ({ ok: true }), recordEntryVersion: async () => ({ ok: true, id: "v2", versionNo: 2 })
    }
  });
  assert.match((await service.restoreEntryVersionField({ versionId: "v1", field: { kind: "bad" } })).error, /Unsupported/);
  assert.match((await service.restoreEntryVersionField({ versionId: "v1", field: { kind: "section", title: "Missing" } })).error, /没有这个字段/);
  assert.equal((await service.restoreEntryVersionField({ versionId: "v1", field: { kind: "section", title: "CEO" } })).ok, true);
  assert.equal(entry.sections.CEO, "Alice");
  assert.equal((await service.restoreEntryVersionField({ versionId: "v1", field: { kind: "aliases" } })).ok, true);
  assert.deepEqual(entry.companyAliases, ["Alias"]);
});

test("entry version create normalizes rich lifecycle fields and primitive input", async () => {
  const written = [];
  const service = createEntryVersionApiService({
    readClientState: async () => ({ entries: [] }),
    postgresWikiStore: {
      readEntryById: async () => null,
      writeEntryRecord: async (entry) => { written.push(clone(entry)); return { ok: true }; }
    }
  });
  assert.match((await service.createEntry({ entry: "invalid" })).error, /required/);
  const result = await service.createEntry({
    actor: "",
    reason: "",
    entry: {
      id: " rich ", title: " Rich Entry ", type: " 行业 ", status: "已发布", owner: "owner",
      createdAt: "2020-01-01", ingestedAt: "2020-01-02", watch: 1,
      summary: " summary ", companyIntro: " body ", sections: null,
      tags: ["custom"], sourceIds: ["s1"], timeline: [{ date: "2020", text: "born" }],
      versions: [{ at: "2020", by: "owner", reason: "seed" }]
    }
  });
  assert.equal(result.ok, true);
  assert.equal(written[0].id, "rich");
  assert.equal(written[0].title, "Rich Entry");
  assert.equal(written[0].status, "已发布");
  assert.equal(written[0].watch, true);
  assert.deepEqual(written[0].sections, {});
  assert.deepEqual(written[0].tags, ["custom"]);
  assert.equal(written[0].versions[0].reason, "seed");
});

test("entry version update applies every editable field and contains repository write errors", async () => {
  const entry = { id: "e", title: "Old", type: "公司", versions: null };
  const store = {
    readEntryById: async () => entry,
    writeEntryRecord: async () => ({ ok: true }),
    recordEntryVersion: async () => ({ ok: false, error: "version skipped" })
  };
  const service = createEntryVersionApiService({ postgresWikiStore: store });
  const patch = {
    title: "New", type: "人物", summary: "summary", companyIntro: "body", companyIntroData: { oneLine: {} },
    sections: { 正文: "body" }, formattedSections: { 正文: {} }, companyAliases: ["Alias"], tags: ["tag"],
    personProfile: { name: "New" }, personFacts: [{ value: "fact" }], evidence: [{ sourceId: "s1" }],
    status: "should-not-apply"
  };
  const result = await service.updateEntry({ entryId: " e ", patch, actor: "", reason: "" });
  assert.equal(result.ok, false);
  assert.equal(result.error, "version skipped");
  assert.equal(entry.title, "New");
  assert.equal(entry.status, "已发布");
  assert.deepEqual(entry.companyAliases, ["Alias"]);
  assert.equal(entry.versions[0].by, "当前用户");

  store.recordEntryVersion = async () => ({ ok: true, id: "v2", versionNo: 2 });
  store.writeEntryRecord = async () => ({ ok: false, error: "write rejected" });
  assert.equal((await service.updateEntry({ entryId: "e" })).error, "write rejected");
  store.writeEntryRecord = async () => ({ ok: false });
  assert.equal((await service.updateEntry({ entryId: "e" })).ok, false);
});

test("entry version update writes content and version pointer through one command", async () => {
  let entry = { id: "industry_1", title: "报告", type: "行业", status: "已发布", summary: "旧摘要" };
  let writes = 0;
  let legacyVersionCalls = 0;
  const service = createEntryVersionApiService({
    postgresWikiStore: {
      readEntryById: async () => clone(entry),
      writeEntryRecord: async (next) => {
        writes += 1;
        entry = clone(next);
        return { ok: true };
      },
      recordEntryVersion: async () => {
        legacyVersionCalls += 1;
        return { ok: true, id: "legacy", versionNo: 1 };
      },
      recordEntryVersionAndUpdatePointer: async ({ entry: snapshot }) => {
        assert.equal(snapshot.summary, "新摘要");
        return { ok: true, id: "version_1", versionNo: 1 };
      }
    }
  });

  const result = await service.updateEntry({ entryId: entry.id, patch: { summary: "新摘要" } });

  assert.equal(result.ok, true);
  assert.equal(writes, 1);
  assert.equal(legacyVersionCalls, 0);
  assert.equal(entry.currentVersionId, "version_1");
});
