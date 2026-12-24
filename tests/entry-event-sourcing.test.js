"use strict";

const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const {
  EntryEventAggregate,
  ENTRY_EVENT_TYPES,
  createEntryCreatedEvent
} = require("../core/domain/entry-event-aggregate.js");
const { PublishEntryFromEventsUseCase } = require("../core/application/publish-entry-from-events-use-case.js");
const { EventStorePort } = require("../core/ports/event-store-port.js");
const { InMemoryEventStore } = require("../adapters/repositories/in-memory-event-store.js");
const { PostgresEventStore } = require("../adapters/repositories/postgres-event-store.js");

test("wiki_events table is part of the core postgres schema", () => {
  const schema = readFileSync(path.join(__dirname, "..", "sql/postgres-wiki-core.sql"), "utf8");

  assert.match(schema, /CREATE TABLE IF NOT EXISTS wiki_events/);
  assert.match(schema, /UNIQUE \(aggregate_id, version\)/);
  assert.match(schema, /wiki_events_aggregate_version_idx/);
});

test("EntryEventAggregate replays entry state from an immutable event stream", () => {
  const events = [
    createEntryCreatedEvent({
      entryId: "entry_1",
      title: "星辰天合",
      sections: { 产品: "机器人" },
      createdAt: "2026-07-03T00:00:00.000Z"
    }),
    {
      type: ENTRY_EVENT_TYPES.PUBLISHED,
      payload: { entryId: "entry_1", actor: "tester", publishedAt: "2026-07-03T00:01:00.000Z" },
      version: 2
    }
  ];

  const aggregate = EntryEventAggregate.fromEvents(events);

  assert.equal(aggregate.id, "entry_1");
  assert.equal(aggregate.status, "published");
  assert.equal(aggregate.version, 2);
  assert.deepEqual(aggregate.toEntryJson(), {
    id: "entry_1",
    title: "星辰天合",
    type: "公司",
    status: "published",
    sections: { 产品: "机器人" },
    publishedAt: "2026-07-03T00:01:00.000Z",
    updatedAt: "2026-07-03T00:01:00.000Z"
  });
});

test("PublishEntryFromEventsUseCase appends EntryPublished and syncs the read projection", async () => {
  const eventStore = new InMemoryEventStore({
    entry_1: [createEntryCreatedEvent({
      entryId: "entry_1",
      title: "星辰天合",
      sections: { 产品: "机器人" },
      createdAt: "2026-07-03T00:00:00.000Z"
    })]
  });
  const projections = [];
  const emitted = [];
  const useCase = new PublishEntryFromEventsUseCase({
    eventStore,
    projectionRepository: { save: async (entry) => projections.push(entry) },
    eventBus: { emit: async (type, payload) => emitted.push({ type, payload }) },
    now: () => "2026-07-03T00:01:00.000Z"
  });

  assert.ok(eventStore instanceof EventStorePort);
  const result = await useCase.execute({ entryId: "entry_1", actor: "tester" });
  const events = await eventStore.loadEvents("entry_1");
  const replayed = EntryEventAggregate.fromEvents(events);

  assert.equal(result.ok, true);
  assert.deepEqual({ entryId: result.entryId, version: result.version, eventCount: result.eventCount }, {
    entryId: "entry_1",
    version: 2,
    eventCount: 1
  });
  assert.deepEqual(events.map((event) => event.type), [ENTRY_EVENT_TYPES.CREATED, ENTRY_EVENT_TYPES.PUBLISHED]);
  assert.equal(replayed.toEntryJson().status, projections[0].status);
  assert.deepEqual(emitted, [{
    type: ENTRY_EVENT_TYPES.PUBLISHED,
    payload: {
      entryId: "entry_1",
      actor: "tester",
      publishedAt: "2026-07-03T00:01:00.000Z"
    }
  }]);
});

test("PostgresEventStore uses append-only wiki_events SQL for publish events", async () => {
  const calls = [];
  const store = new PostgresEventStore({
    query: async (sql, params) => {
      calls.push({ sql, params });
      if (/MAX\(version\)/.test(sql)) return { rows: [{ version: 1 }] };
      return { rows: [] };
    }
  });

  const result = await store.appendEvents("entry_1", [{
    type: ENTRY_EVENT_TYPES.PUBLISHED,
    payload: { entryId: "entry_1", actor: "tester" }
  }], 1);

  assert.ok(store instanceof EventStorePort);
  assert.deepEqual(result, { ok: true, aggregateId: "entry_1", appended: 1, version: 2 });
  assert.match(calls[1].sql, /INSERT INTO wiki_events/);
  assert.doesNotMatch(calls.map((call) => call.sql).join("\n"), /UPDATE wiki_entries|DELETE FROM wiki_entries/);
});

test("PostgresEventStore loads events in stream order", async () => {
  const store = new PostgresEventStore({
    query: async (sql, params) => {
      assert.match(sql, /ORDER BY version ASC/);
      assert.deepEqual(params, ["entry_1"]);
      return {
        rows: [{
          aggregate_id: "entry_1",
          event_type: ENTRY_EVENT_TYPES.CREATED,
          payload: { entryId: "entry_1", title: "星辰天合" },
          version: 1,
          created_at: new Date("2026-07-03T00:00:00.000Z")
        }]
      };
    }
  });

  assert.deepEqual(await store.loadEvents("entry_1"), [{
    aggregateId: "entry_1",
    type: ENTRY_EVENT_TYPES.CREATED,
    payload: { entryId: "entry_1", title: "星辰天合" },
    version: 1,
    createdAt: "2026-07-03T00:00:00.000Z"
  }]);
});
