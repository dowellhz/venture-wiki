"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createLocalIngestStateAdapter
} = require("../storage/local/ingest-state-adapter.js");

test("local ingest state adapter commits changed targets over the latest snapshot", async () => {
  let state = {
    entries: [{ id: "entry_existing", title: "原条目" }],
    drafts: [{ id: "draft_remove", title: "待发布草稿" }],
    sources: [],
    pipeline: [],
    companyTaxonomy: [{ level1: "企业服务", level2: ["数据基础设施"] }],
    financingRadar: { notificationClaims: { claim_1: { status: "sent" } } }
  };
  const events = [];
  const writes = [];
  const adapter = createLocalIngestStateAdapter({
    readState: async () => state,
    writeState: async (next) => { state = next; writes.push(next); },
    appendAuditEvent: async (type, detail) => events.push({ type, detail })
  });

  const working = await adapter.loadContext({ companyName: "示例公司" });
  assert.notEqual(working, state);
  assert.deepEqual(Object.keys(working).sort(), [
    "companyTaxonomy", "draftCount", "drafts", "entries", "pipeline", "sources"
  ]);
  working.entries[0] = { id: "entry_existing", title: "入库更新条目" };
  working.drafts = [];
  working.sources.unshift({ id: "source_new", title: "新增来源" });
  working.pipeline.unshift({ id: "pipeline_new", title: "新增流水项" });
  working.companyTaxonomy = [{ level1: "企业服务", level2: ["数据基础设施", "数据库"] }];
  state = {
    ...state,
    entries: [...state.entries, { id: "entry_concurrent", title: "并发新增" }],
    financingRadar: {
      notificationClaims: {
        ...state.financingRadar.notificationClaims,
        claim_2: { status: "sending" }
      }
    }
  };
  await adapter.saveState(working, { results: 1 });

  assert.equal(writes.length, 1);
  assert.equal(state.entries.find((entry) => entry.id === "entry_existing").title, "入库更新条目");
  assert.equal(state.entries.find((entry) => entry.id === "entry_concurrent").title, "并发新增");
  assert.equal(state.drafts.some((draft) => draft.id === "draft_remove"), false);
  assert.equal(state.sources[0].id, "source_new");
  assert.equal(state.pipeline[0].id, "pipeline_new");
  assert.deepEqual(state.financingRadar.notificationClaims.claim_2, { status: "sending" });
  assert.deepEqual(state.companyTaxonomy[0].level2, ["数据基础设施", "数据库"]);
  assert.deepEqual(working, state);
  assert.deepEqual(events.map((event) => event.type), [
    "materials.ingest.local_work_state_read",
    "materials.ingest.local_targeted_commit"
  ]);
  assert.equal(events[0].detail.scope, "ingest.context.read");
  assert.deepEqual(events[1].detail.targets, [
    { targetType: "entries", targetId: "entry_existing" },
    { targetType: "drafts", targetId: "draft_remove" },
    { targetType: "sources", targetId: "source_new" },
    { targetType: "pipeline", targetId: "pipeline_new" },
    { targetType: "projection", targetId: "companyTaxonomy" }
  ]);
});

test("local ingest state adapter rejects undeclared projection writes", async () => {
  let state = { entries: [], drafts: [], sources: [], pipeline: [] };
  const adapter = createLocalIngestStateAdapter({
    readState: async () => state,
    writeState: async (next) => { state = next; }
  });
  const working = await adapter.loadContext();
  working.lintHealth = { score: 100 };

  await assert.rejects(
    () => adapter.saveState(working),
    /unsupported local ingest projection target: lintHealth/i
  );
  assert.equal(state.lintHealth, undefined);
});

test("local ingest state adapter rejects a concurrent change to the same target", async () => {
  let state = { entries: [{ id: "entry_1", title: "原条目" }], drafts: [], sources: [], pipeline: [] };
  let writes = 0;
  const adapter = createLocalIngestStateAdapter({
    readState: async () => state,
    writeState: async () => { writes += 1; },
    appendAuditEvent: async () => {}
  });
  const working = await adapter.loadContext();
  working.entries[0].title = "入库结果";
  state = { ...state, entries: [{ id: "entry_1", title: "并发人工编辑" }] };

  await assert.rejects(
    () => adapter.saveState(working),
    /State changed during long-running task.*entries:entry_1/
  );
  assert.equal(writes, 0);
  assert.equal(state.entries[0].title, "并发人工编辑");
});
