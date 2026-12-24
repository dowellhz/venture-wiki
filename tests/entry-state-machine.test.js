const test = require("node:test");
const assert = require("node:assert/strict");
const {
  ENTRY_STATES,
  DRAFT_STATES,
  createEntryStateMachine,
  createDraftStateMachine,
  setInitialEntryStatus,
  ensureEntryStatus,
  canTransitionEntryStatus,
  canTransitionDraftStatus
} = require("../entry/entry-state-machine.js");

test("EntryStateMachine allows declared lifecycle transitions", () => {
  const entry = { id: "entry1", status: ENTRY_STATES.DRAFT };
  const machine = createEntryStateMachine(entry, { now: () => "2026-07-03T00:00:00.000Z" });

  const result = machine.transition(ENTRY_STATES.PUBLISHED);

  assert.equal(result.ok, true);
  assert.equal(result.from, ENTRY_STATES.DRAFT);
  assert.equal(result.to, ENTRY_STATES.PUBLISHED);
  assert.equal(entry.status, ENTRY_STATES.PUBLISHED);
  assert.equal(entry.updatedAt, "2026-07-03T00:00:00.000Z");
});

test("EntryStateMachine rejects illegal transitions with a clear error", () => {
  const entry = { id: "entry1", status: ENTRY_STATES.ARCHIVED };
  const result = createEntryStateMachine(entry).transition(ENTRY_STATES.PUBLISHED);

  assert.equal(result.ok, false);
  assert.match(result.error, /illegal state transition/);
  assert.match(result.error, /已归档 -> 已发布/);
  assert.equal(entry.status, ENTRY_STATES.ARCHIVED);
});

test("draft entries can be automatically archived after evidence exhaustion", () => {
  const entry = { id: "entry1", status: ENTRY_STATES.DRAFT };
  const result = createEntryStateMachine(entry).transition(ENTRY_STATES.ARCHIVED);

  assert.equal(result.ok, true);
  assert.equal(entry.status, ENTRY_STATES.ARCHIVED);
});

test("Entry lifecycle helpers initialize and check states", () => {
  const entry = {};

  setInitialEntryStatus(entry, ENTRY_STATES.DRAFT);
  assert.equal(entry.status, ENTRY_STATES.DRAFT);
  assert.equal(canTransitionEntryStatus(ENTRY_STATES.DRAFT, ENTRY_STATES.PUBLISHED), true);
  assert.equal(canTransitionEntryStatus(ENTRY_STATES.ARCHIVED, ENTRY_STATES.PUBLISHED), false);

  const missing = {};
  ensureEntryStatus(missing, ENTRY_STATES.PUBLISHED);
  assert.equal(missing.status, ENTRY_STATES.PUBLISHED);
});

test("DraftStateMachine validates lifecycle without overwriting draft quality status", () => {
  const draft = { id: "draft1", status: "ready" };
  const publish = createDraftStateMachine(draft).transition(DRAFT_STATES.PUBLISHED, { touchUpdatedAt: false });

  assert.equal(publish.ok, true);
  assert.equal(publish.from, DRAFT_STATES.DRAFT);
  assert.equal(publish.to, DRAFT_STATES.PUBLISHED);
  assert.equal(draft.status, "ready");
  assert.equal(draft.lifecycleStatus, undefined);
  assert.equal(canTransitionDraftStatus(DRAFT_STATES.DRAFT, DRAFT_STATES.REJECTED), true);
  assert.equal(canTransitionDraftStatus(DRAFT_STATES.PUBLISHED, DRAFT_STATES.REJECTED), false);
});

test("DraftStateMachine can archive an unpublished draft without changing quality status", () => {
  const draft = { id: "draft1", status: "blocked" };
  const archive = createDraftStateMachine(draft, { writeStatus: true })
    .transition(DRAFT_STATES.ARCHIVED, { touchUpdatedAt: false });

  assert.equal(archive.ok, true);
  assert.equal(draft.status, "blocked");
  assert.equal(draft.lifecycleStatus, DRAFT_STATES.ARCHIVED);
  assert.equal(canTransitionDraftStatus(DRAFT_STATES.ARCHIVED, DRAFT_STATES.PUBLISHED), false);
});
