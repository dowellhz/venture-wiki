"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createFeishuConnectorProjectionReader
} = require("../connectors/feishu/connector-state-projection-reader.js");

test("Feishu connector projection returns ordinary state without loading entry sources", async () => {
  let bundleReads = 0;
  const projection = { entries: [{ id: "entry_1" }], drafts: [] };
  const reader = createFeishuConnectorProjectionReader({
    readProjection: async () => projection,
    readEntryBundle: async () => {
      bundleReads += 1;
      return null;
    }
  });

  assert.equal(await reader.readConnectorState("feishu.company.lookup"), projection);
  assert.equal(bundleReads, 0);
});

test("Feishu source projection resolves the named entry and hydrates only its sources", async () => {
  const bundleIds = [];
  const reader = createFeishuConnectorProjectionReader({
    readProjection: async () => ({
      entries: [
        { id: "entry_active", title: "当前公司", type: "公司", status: "已发布" },
        { id: "entry_named", title: "目标公司", type: "公司", status: "已发布" }
      ],
      drafts: []
    }),
    readEntryBundle: async (entryId) => {
      bundleIds.push(entryId);
      return {
        entry: { id: entryId, title: "目标公司", revision: 3 },
        state: { sources: [{ id: "source_1", entryId }] }
      };
    }
  });

  const state = await reader.readConnectorState("feishu.source_command", {
    companyName: "目标公司",
    entryId: "entry_active"
  });

  assert.deepEqual(bundleIds, ["entry_named"]);
  assert.equal(state.entries[0].id, "entry_named");
  assert.equal(state.entries[0].revision, 3);
  assert.deepEqual(state.sources, [{ id: "source_1", entryId: "entry_named" }]);
});

test("Feishu source projection can hydrate the active entry by id", async () => {
  const reader = createFeishuConnectorProjectionReader({
    readProjection: async () => ({ entries: [], drafts: [] }),
    readEntryBundle: async (entryId) => ({
      entry: { id: entryId, title: "活动公司" },
      state: { sources: [{ id: "source_active", entryId }] }
    })
  });

  const state = await reader.readConnectorState("feishu.ref.detail", { entryId: "entry_active" });

  assert.equal(state.entries[0].id, "entry_active");
  assert.equal(state.sources[0].id, "source_active");
});

test("Feishu source projection fails closed when the entry bundle port is missing", async () => {
  const reader = createFeishuConnectorProjectionReader({
    readProjection: async () => ({ entries: [], drafts: [] })
  });

  await assert.rejects(
    () => reader.readConnectorState("feishu.source_command", { entryId: "entry_1" }),
    (error) => error.code === "FEISHU_ENTRY_SOURCE_PROJECTION_UNAVAILABLE" && error.retryable === false
  );
});

test("Feishu connector projection reports a retryable unavailable result", async () => {
  const reader = createFeishuConnectorProjectionReader({
    readProjection: async () => null
  });

  await assert.rejects(
    () => reader.readConnectorState("feishu.company.lookup"),
    (error) => error.code === "FEISHU_CONNECTOR_PROJECTION_UNAVAILABLE" && error.retryable === true
  );
});
