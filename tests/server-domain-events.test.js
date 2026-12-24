"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createEventBus } = require("../shared/event-bus.js");
const { ENTRY_EVENTS } = require("../shared/domain-events.js");
const { registerDomainEventSubscribers } = require("../server/server-domain-events.js");

function createTestbed({
  recommendationService = null,
  searchIndexService = null,
  env = {},
  feishuConnector = null
} = {}) {
  const calls = [];
  const eventBus = createEventBus();
  registerDomainEventSubscribers({
    eventBus,
    audit: { record: async () => {} },
    contentRelationService: {
      enqueueEntry: async (entryId, options) => {
        calls.push(["enqueue", entryId, options.actor, options.sourceRevision]);
        return { ok: true };
      },
      retractEntry: async (entryId) => {
        calls.push(["retract", entryId]);
        return { ok: true };
      }
    },
    recommendationService,
    searchIndexService,
    feishuConnector,
    wikiLintService: { invalidateCache: async () => {} },
    vectorStore: {
      deleteBySourceIds: async (sourceIds) => {
        calls.push(["vector-delete", sourceIds]);
        return { ok: true };
      }
    },
    enqueuePersistedJob: async (_jobId, metadata) => {
      calls.push(["search-index", metadata.type, metadata.payload.entryId]);
      return { ok: true, queued: true };
    },
    serverLogger: { info: () => {} },
    env
  });
  return { calls, eventBus };
}

test("published and updated entry events enqueue one relation refresh", async () => {
  const { calls, eventBus } = createTestbed();

  await eventBus.emit(ENTRY_EVENTS.PUBLISHED, {
    entryId: "entry_1",
    actor: "发布人",
    sourceRevision: "hash_1"
  });
  await eventBus.emit(ENTRY_EVENTS.UPDATED, {
    entryId: "entry_2",
    actor: "编辑人"
  });

  assert.deepEqual(calls, [
    ["enqueue", "entry_1", "发布人", "hash_1"],
    ["search-index", "entry-search-index", "entry_1"],
    ["enqueue", "entry_2", "编辑人", ""],
    ["search-index", "entry-search-index", "entry_2"]
  ]);
});

test("durable publication cutover leaves search and notification to the outbox worker", async () => {
  const notifications = [];
  const { calls, eventBus } = createTestbed({
    env: {
      ENTRY_PUBLICATION_DURABLE_CONSUMERS_ENABLED: "1",
      FEISHU_ENTRY_EVENT_NOTIFY: "1"
    },
    feishuConnector: {
      broadcastText: async (message) => {
        notifications.push(message);
        return { ok: true };
      }
    }
  });

  await eventBus.emit(ENTRY_EVENTS.PUBLISHED, {
    entryId: "entry_1",
    actor: "发布人",
    sourceRevision: "hash_1"
  });

  assert.deepEqual(calls, [["enqueue", "entry_1", "发布人", "hash_1"]]);
  assert.deepEqual(notifications, []);
});

test("entry events enqueue typed materialized recommendations and invalidate deleted subjects", async () => {
  const recommendationCalls = [];
  const { eventBus } = createTestbed({
    recommendationService: {
      enqueue: async (options) => {
        recommendationCalls.push(["enqueue", options.recommendationType, options.subjectRefId]);
        return { ok: true };
      },
      invalidate: async (options) => {
        recommendationCalls.push(["invalidate", options.subjectRefType, options.subjectRefId]);
        return { ok: true };
      }
    }
  });

  await eventBus.emit(ENTRY_EVENTS.PUBLISHED, {
    entryId: "company_1",
    type: "公司"
  });
  await eventBus.emit(ENTRY_EVENTS.PUBLISHED, {
    entryId: "report_1",
    type: "行业"
  });
  await eventBus.emit(ENTRY_EVENTS.DELETED, {
    entryId: "report_1",
    type: "行业"
  });

  assert.deepEqual(recommendationCalls, [
    ["enqueue", "company_similarity", "company_1"],
    ["enqueue", "company_related_research", "company_1"],
    ["enqueue", "report_further_reading", "report_1"],
    ["invalidate", "wiki_entry", "report_1"]
  ]);
});

test("deleted entry events retract relations and pending work", async () => {
  const { calls, eventBus } = createTestbed();

  await eventBus.emit(ENTRY_EVENTS.DELETED, { entryId: "entry_1" });

  assert.deepEqual(calls, [
    ["retract", "entry_1"],
    ["vector-delete", ["wiki-entry:entry_1"]]
  ]);
});

test("deleted entry events prefer the Retrieval search-index contract", async () => {
  const indexCalls = [];
  const { calls, eventBus } = createTestbed({
    searchIndexService: {
      invalidateEntry: async (entryId) => {
        indexCalls.push(entryId);
        return { ok: true };
      }
    }
  });

  await eventBus.emit(ENTRY_EVENTS.DELETED, { entryId: "entry_1" });

  assert.deepEqual(calls, [["retract", "entry_1"]]);
  assert.deepEqual(indexCalls, ["entry_1"]);
});

test("disposable smoke entry events do not enqueue or retract production projections", async () => {
  const recommendationCalls = [];
  const { calls, eventBus } = createTestbed({
    recommendationService: {
      enqueue: async (options) => {
        recommendationCalls.push(options);
        return { ok: true };
      },
      invalidate: async (options) => {
        recommendationCalls.push(options);
        return { ok: true };
      }
    }
  });
  const entry = {
    id: "entry_smoke_events",
    type: "公司",
    tags: ["公司", "smoke-fixture"]
  };

  await eventBus.emit(ENTRY_EVENTS.UPDATED, { entryId: entry.id, entry });
  await eventBus.emit(ENTRY_EVENTS.DELETED, { entryId: entry.id, entry });

  assert.deepEqual(calls, []);
  assert.deepEqual(recommendationCalls, []);
});

test("published reports enqueue durable presentation generation", async () => {
  const calls = [];
  const eventBus = createEventBus();
  registerDomainEventSubscribers({
    eventBus,
    audit: { record: async () => {} },
    contentRelationService: { enqueueEntry: async () => ({ ok: true }) },
    wikiLintService: { invalidateCache: async () => {} },
    vectorStore: { deleteBySourceIds: async () => ({ ok: true }) },
    enqueuePersistedJob: async () => ({ ok: true, queued: true }),
    entryPresentationJobService: {
      ensurePresentation: async (entryId, options) => {
        calls.push(["ensure", entryId, options.reason, options.actor]);
        return { ok: true, accepted: true };
      }
    },
    serverLogger: { info: () => {} },
    env: {}
  });

  await eventBus.emit(ENTRY_EVENTS.PUBLISHED, {
    entryId: "weekly_1",
    type: "速递",
    sourceRevision: "hash_1",
    title: "医疗周报"
  });

  assert.deepEqual(calls, [
    ["ensure", "weekly_1", "entry_changed", "条目变更事件"]
  ]);
});


test("published event exposes partial Feishu delivery failure to durable publication processing", async () => {
  const eventBus = createEventBus();
  registerDomainEventSubscribers({
    eventBus, audit: { record: async () => {} }, serverLogger: { info: () => {} },
    env: { FEISHU_ENTRY_EVENT_NOTIFY: "1" },
    enqueuePersistedJob: async () => ({ ok: true, queued: true }),
    feishuConnector: { broadcastText: async () => ({ ok: true, sent: 1, failed: 1 }) }
  });
  const delivered = await eventBus.emit(ENTRY_EVENTS.PUBLISHED, { entryId: "company" });
  assert.equal(delivered.results.filter(result => result.status === "rejected").length, 1);
  assert.match(delivered.results.find(result => result.status === "rejected").reason.message, /未全部确认送达/);
});
