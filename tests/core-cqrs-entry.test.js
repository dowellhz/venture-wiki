"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { CommandBus } = require("../core/cqrs/command-bus.js");
const { QueryBus } = require("../core/cqrs/query-bus.js");
const { PublishEntryCommand } = require("../core/commands/publish-entry-command.js");
const { GetEntryQuery } = require("../core/queries/get-entry-query.js");
const { PublishEntryCommandHandler } = require("../core/application/publish-entry-command-handler.js");
const { GetEntryQueryHandler } = require("../core/application/get-entry-query-handler.js");
const { EntryRepositoryPort } = require("../core/ports/entry-repository-port.js");
const { EntryReadRepositoryPort } = require("../core/ports/entry-read-repository-port.js");
const { InMemoryEntryRepository } = require("../adapters/repositories/in-memory-entry-repository.js");
const { InMemoryEntryReadRepository } = require("../adapters/repositories/in-memory-entry-read-repository.js");
const { CachedEntryReadRepository } = require("../adapters/repositories/cached-entry-read-repository.js");
const { PostgresEntryReadRepository } = require("../adapters/repositories/postgres-entry-read-repository.js");

test("CQRS command path publishes through CommandBus without returning domain objects", async () => {
  const writeRepository = new InMemoryEntryRepository([{
    id: "entry_1",
    title: "星辰天合",
    type: "公司",
    status: "draft",
    sections: { 产品: "机器人" }
  }]);
  const audits = [];
  const commandBus = new CommandBus().register(PublishEntryCommand, new PublishEntryCommandHandler({
    entryRepository: writeRepository,
    auditService: { record: async (event) => audits.push(event) },
    now: () => "2026-07-03T00:00:00.000Z"
  }));

  assert.ok(writeRepository instanceof EntryRepositoryPort);
  const result = await commandBus.dispatch(new PublishEntryCommand({ entryId: "entry_1", actor: "tester" }));

  assert.deepEqual(result, { ok: true, entryId: "entry_1" });
  assert.equal(Object.hasOwn(result, "entry"), false);
  assert.equal((await writeRepository.findById("entry_1")).status, "published");
  assert.deepEqual(audits.map((event) => event.type), ["entry.published"]);
});

test("CQRS query path reads through independent read repository and QueryBus", async () => {
  const readRepository = new InMemoryEntryReadRepository([{
    id: "entry_1",
    title: "星辰天合",
    type: "公司",
    status: "published",
    sections: { 产品: "机器人" }
  }]);
  const queryBus = new QueryBus().register(GetEntryQuery, new GetEntryQueryHandler({
    entryReadRepository: readRepository
  }));

  assert.ok(readRepository instanceof EntryReadRepositoryPort);
  const result = await queryBus.execute(new GetEntryQuery({ entryId: "entry_1" }));

  assert.equal(result.ok, true);
  assert.deepEqual(result.entry, {
    id: "entry_1",
    title: "星辰天合",
    type: "公司",
    status: "published",
    sections: { 产品: "机器人" }
  });
});

test("CachedEntryReadRepository gives the query side an independent TTL cache", async () => {
  let calls = 0;
  const readRepository = {
    async findById(id) {
      calls += 1;
      return { id, title: `title-${calls}` };
    },
    async findSummaries() {
      return [];
    }
  };
  const cachedReadRepository = new CachedEntryReadRepository({
    entryReadRepository: readRepository,
    ttlMs: 60000
  });
  const handler = new GetEntryQueryHandler({ entryReadRepository: cachedReadRepository });

  assert.ok(cachedReadRepository instanceof EntryReadRepositoryPort);
  assert.equal((await handler.handle(new GetEntryQuery({ entryId: "entry_1" }))).entry.title, "title-1");
  assert.equal((await handler.handle(new GetEntryQuery({ entryId: "entry_1" }))).entry.title, "title-1");
  assert.equal(calls, 1);
  assert.deepEqual(cachedReadRepository.cache.stats().hits, 1);
});

test("PostgresEntryReadRepository is read-only and returns DTOs for query handlers", async () => {
  const calls = [];
  const readRepository = new PostgresEntryReadRepository({
    query: async (sql, params) => {
      calls.push({ sql, params });
      return {
        rows: [{
          id: params[0],
          title: "星辰天合",
          entry_type: "公司",
          status: "published",
          data: { sections: { 产品: "机器人" } },
          updated_at: new Date("2026-07-03T00:00:00.000Z")
        }]
      };
    }
  });

  const entry = await readRepository.findById("entry_1");

  assert.ok(readRepository instanceof EntryReadRepositoryPort);
  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /SELECT id, title, entry_type, status, data, updated_at/);
  assert.doesNotMatch(calls[0].sql, /INSERT|UPDATE|DELETE/);
  assert.deepEqual(entry, {
    id: "entry_1",
    title: "星辰天合",
    type: "公司",
    status: "published",
    sections: { 产品: "机器人" },
    updatedAt: "2026-07-03T00:00:00.000Z"
  });
});
