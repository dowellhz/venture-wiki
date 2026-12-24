"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  ENTRY_PUBLICATION_EVENT_TYPE,
  createEntryPublishedEvent
} = require("../entry/entry-publication-event.js");

test("entry publication event is deterministic for one committed revision", () => {
  const input = {
    entry: {
      id: "entry_1",
      title: "示例企业",
      type: "公司",
      updatedAt: "2026-10-05T08:00:00+08:00"
    },
    aggregateRevision: 4,
    draftId: "draft_1",
    actor: "自动确认",
    sourceIds: ["source_1", "source_1", "source_2"],
    autoApproved: true
  };

  const first = createEntryPublishedEvent(input);
  const replay = createEntryPublishedEvent(input);
  assert.deepEqual(replay, first);
  assert.equal(first.eventType, ENTRY_PUBLICATION_EVENT_TYPE);
  assert.equal(first.eventId, "entry-published:entry_1:revision-4");
  assert.equal(first.aggregateRevision, 4);
  assert.equal(first.occurredAt, "2026-10-05T00:00:00.000Z");
  assert.deepEqual(first.payload.sourceIds, ["source_1", "source_2"]);
  assert.deepEqual(first.payload.deliveryKinds, []);
});

test("entry publication event routes frozen weekly reports to durable email delivery", () => {
  const event = createEntryPublishedEvent({
    entry: {
      id: "weekly_1",
      title: "周报",
      type: "速递",
      weeklyFinancing: { outputDir: "data/weekly-financing/week_1" },
      updatedAt: "2026-10-05T00:00:00.000Z"
    },
    aggregateRevision: 1
  });
  assert.deepEqual(event.payload.deliveryKinds, ["weekly-financing-email"]);
});

test("entry publication event preserves explicitly enabled monthly financing delivery", () => {
  const event = createEntryPublishedEvent({
    entry: {
      id: "monthly_1",
      title: "月报",
      type: "速递",
      financingTrend: {
        outputDir: "data/financing-trends/ai-2026-08",
        deliveryKinds: ["monthly-financing-email"]
      },
      updatedAt: "2026-10-05T00:00:00.000Z"
    },
    aggregateRevision: 3
  });
  assert.deepEqual(event.payload.deliveryKinds, ["monthly-financing-email"]);
});

test("entry publication event rejects missing identity, revision, or time", () => {
  assert.throws(() => createEntryPublishedEvent({}), /entry.id is required/);
  assert.throws(() => createEntryPublishedEvent({ entry: { id: "entry_1" }, aggregateRevision: -1 }), /non-negative integer/);
  assert.throws(() => createEntryPublishedEvent({
    entry: { id: "entry_1" }, aggregateRevision: 1, occurredAt: "not-a-date"
  }), /valid timestamp/);
});
