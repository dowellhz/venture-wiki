const test = require("node:test");
const assert = require("node:assert/strict");
const { createEntryVersionApiService } = require("./helpers/entry-version-api-test-service.js");

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

test("entry version recording covers state lookup, missing entries and audit defaults", async () => {
  const writes = [];
  const audits = [];
  const entry = { id: "e", title: "Acme", updatedAt: "" };
  const store = {
    readEntryById: async () => null,
    writeEntryRecord: async (value) => { writes.push(clone(value)); return { ok: true }; },
    recordEntryVersionAndUpdatePointer: async () => ({ ok: true, id: "v1", versionNo: 1 })
  };
  const service = createEntryVersionApiService({
    postgresWikiStore: store,
    appendAuditEvent: async (type, detail) => audits.push({ type, detail })
  });
  assert.equal(await service.recordEntryVersionFromState(""), null);
  assert.equal(await service.recordEntryVersionFromState("missing"), null);
  const recorded = await service.recordEntryVersionFromState("e", { state: { entries: [entry] } });
  assert.equal(recorded.id, "v1");
  assert.equal(entry.currentVersionNo, 1);
  assert.match(entry.updatedAt, /^\d{4}-/);
  assert.equal(audits[0].detail.actor, "版本控制");
  assert.equal(writes.length, 0);

  const unavailable = createEntryVersionApiService({ postgresWikiStore: { readEntryById: async () => entry, writeEntryRecord: async () => ({ ok: true }) } });
  assert.equal(await unavailable.recordEntryVersionFromState("e"), null);
});

test("entry version restore reports repository gaps and source-link write failures", async () => {
  const version = { id: "v1", entryId: "e", versionNo: 1, snapshot: { sourceIds: ["s1"] } };
  let service = createEntryVersionApiService({ postgresWikiStore: { getEntryVersion: async () => version } });
  assert.match((await service.restoreEntryVersion({ versionId: "v1" })).error, /repository not enabled/i);
  assert.match((await service.restoreEntryVersionField({ versionId: "v1", field: { kind: "summary" } })).error, /repository not enabled/i);

  service = createEntryVersionApiService({ postgresWikiStore: {
    getEntryVersion: async () => version,
    readEntryById: async () => null,
    writeEntryRecord: async () => ({ ok: true })
  } });
  assert.match((await service.restoreEntryVersion({ versionId: "v1" })).error, /Entry not found/);

  const entry = { id: "e", title: "Current", type: "公司", versions: [] };
  service = createEntryVersionApiService({ postgresWikiStore: {
    getEntryVersion: async () => version,
    readEntryById: async () => entry,
    writeEntryRecord: async () => ({ ok: true }),
    replaceEntrySourceLinks: async () => ({ ok: false }),
    recordEntryVersion: async () => ({ ok: true, id: "v2", versionNo: 2 })
  } });
  await assert.rejects(service.restoreEntryVersion({ versionId: "v1" }), /source link restore failed/i);
});

test("entry version field restore covers all scalar field kinds and snapshot fallbacks", async () => {
  const entry = { id: "e", title: "Acme", type: "公司", sections: null, versions: null };
  const version = {
    id: "v1", entryId: "e", versionNo: 1,
    snapshot: { summary: "", companyIntro: "old intro", companyIntroData: null, companyAliases: "invalid", sections: { CEO: 42 } }
  };
  const service = createEntryVersionApiService({ postgresWikiStore: {
    getEntryVersion: async () => version,
    readEntryById: async () => entry,
    writeEntryRecord: async () => ({ ok: true }),
    recordEntryVersion: async () => ({ ok: true, id: "v2", versionNo: 2 })
  } });
  for (const field of [
    { kind: "summary" },
    { kind: "companyIntro" },
    { kind: "companyIntroData" },
    { kind: "aliases" },
    { kind: "section", title: " CEO " }
  ]) {
    assert.equal((await service.restoreEntryVersionField({ versionId: "v1", field })).ok, true);
  }
  assert.equal(entry.summary, "");
  assert.equal(entry.companyIntro, "old intro");
  assert.equal(entry.companyIntroData, null);
  assert.deepEqual(entry.companyAliases, []);
  assert.equal(entry.sections.CEO, "42");
  assert.match((await service.restoreEntryVersionField({ versionId: "v1", field: { kind: "section", title: " " } })).error, /Unsupported/);
});
