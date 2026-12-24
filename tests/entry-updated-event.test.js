"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  ENTRY_UPDATED_EVENT_TYPE,
  createEntryUpdatedEvent
} = require("../entry/entry-updated-event.js");

test("entry updated event has a revision-stable identity and no delivery route", () => {
  const event = createEntryUpdatedEvent({
    entry: {
      id: "entry_1",
      title: "示例公司",
      type: "公司",
      updatedAt: "2026-10-05T00:00:00.000Z",
      sourceIds: ["source_1", "source_1"]
    },
    aggregateRevision: 3,
    actor: "wiki.lint",
    reason: "wiki_lint_repair",
    changedFields: ["company_intro"]
  });
  assert.equal(event.eventType, ENTRY_UPDATED_EVENT_TYPE);
  assert.equal(event.eventId, "entry-updated:entry_1:revision-3");
  assert.deepEqual(event.payload.sourceIds, ["source_1"]);
  assert.equal(Object.hasOwn(event.payload, "deliveryKinds"), false);
});
