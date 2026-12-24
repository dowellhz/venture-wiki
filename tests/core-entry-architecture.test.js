"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { PublishEntryUseCase } = require("../core/application/publish-entry-use-case.js");
const { Entry, ENTRY_STATUS } = require("../core/domain/entry.js");
const { EntryRepositoryPort } = require("../core/ports/entry-repository-port.js");
const { InMemoryEntryRepository } = require("../adapters/repositories/in-memory-entry-repository.js");
const { PostgresEntryRepository } = require("../adapters/repositories/postgres-entry-repository.js");

test("Entry domain publishes without infrastructure dependencies", () => {
  const entry = new Entry({
    id: "entry_1",
    title: "星辰天合",
    status: "草稿",
    sections: { 产品: "机器人" }
  });

  assert.equal(entry.canPublish(), true);
  entry.publish({ now: () => "2026-07-03T00:00:00.000Z" });
  assert.equal(entry.status, ENTRY_STATUS.PUBLISHED);
  assert.equal(entry.publishedAt, "2026-07-03T00:00:00.000Z");
});

test("PublishEntryUseCase writes through EntryRepositoryPort and audits through a port", async () => {
  const repository = new InMemoryEntryRepository([{
    id: "entry_1",
    title: "星辰天合",
    type: "公司",
    status: "draft",
    sections: { 产品: "机器人" }
  }]);
  const audits = [];
  const useCase = new PublishEntryUseCase({
    entryRepository: repository,
    auditService: { record: async (event) => audits.push(event) },
    now: () => "2026-07-03T00:00:00.000Z"
  });

  assert.ok(repository instanceof EntryRepositoryPort);
  assert.deepEqual(await useCase.execute({ entryId: "entry_1", actor: "tester" }), { ok: true, entryId: "entry_1" });
  assert.equal((await repository.findById("entry_1")).status, "published");
  assert.deepEqual(audits, [{
    type: "entry.published",
    entryId: "entry_1",
    actor: "tester",
    publishedAt: "2026-07-03T00:00:00.000Z"
  }]);
});

test("PublishEntryUseCase can run with an in-memory adapter and no database", async () => {
  const useCase = new PublishEntryUseCase({
    entryRepository: new InMemoryEntryRepository(),
    now: () => "2026-07-03T00:00:00.000Z"
  });

  const result = await useCase.execute({ entryId: "missing" });
  assert.deepEqual(result, { ok: false, error: "Entry not found" });
  assert.equal(result.isFail(), true);
});

test("PostgresEntryRepository delegates writes to the canonical Entry store", async () => {
  const calls = [];
  const repository = new PostgresEntryRepository({
    entryStore: {
      readById: async (id) => {
        calls.push({ operation: "readById", id });
        return { id, title: "星辰天合" };
      },
      save: async (entry) => {
        calls.push({ operation: "save", entry });
        return { ok: true, entryId: entry.id };
      },
      delete: async (id) => {
        calls.push({ operation: "delete", id });
        return true;
      },
      list: async (filter) => {
        calls.push({ operation: "list", filter });
        return [];
      }
    }
  });

  assert.ok(repository instanceof EntryRepositoryPort);
  assert.deepEqual(await repository.findById("entry_1"), { id: "entry_1", title: "星辰天合" });
  assert.deepEqual(await repository.save({ id: "entry_1", title: "星辰天合", type: "公司", status: "published" }), {
    ok: true,
    entryId: "entry_1"
  });
  assert.deepEqual(calls.map((call) => call.operation), ["readById", "save"]);
  assert.equal(calls[1].entry.status, "published");
});
