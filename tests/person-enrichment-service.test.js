const { assertTextFragment } = require("./helpers/text-assertions.js");
const assert = require("node:assert/strict");
const test = require("node:test");
const { createPersonEnrichmentService } = require("../person/services/person-source-enrichment-service.js");

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

test("person enrichment service automatically gates structured manual facts", async () => {
  let state = {
    entries: [
      { id: "company_1", type: "公司", title: "蓝海智能" },
      {
        id: "person_1",
        type: "人物",
        title: "张三",
        status: "草稿",
        personProfile: { dataStatus: "enriched", currentCompanies: ["蓝海智能"] },
        sections: {}
      }
    ]
  };
  const audits = [];
  const service = createPersonEnrichmentService({
    readState: async () => clone(state),
    writeState: async (next) => { state = clone(next); },
    readClientState: async () => clone(state),
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    now: () => "2026-01-01T00:00:00.000Z",
    id: (prefix, parts = []) => `${prefix}_${parts.join("_").replace(/\W+/g, "_")}`
  });

  const created = await service.createEnrichmentJob({
    entryId: "person_1",
    mode: "manual_text",
    text: "蓝海智能 · CEO · 当前任职\n张三表示，企业 AI 会走向行业化。",
    sourceName: "人工粘贴"
  });

  assert.equal(created.ok, true);
  const person = () => state.entries.find((entry) => entry.id === "person_1");
  const company = () => state.entries.find((entry) => entry.id === "company_1");
  assert.equal(person().evidence.length, 1);
  const fact = person().personFacts.find((item) => item.factType === "current_role");
  assert.equal(fact.status, "accepted");
  assert.equal(person().personFacts.some((item) => item.status === "pending"), false);
  assert.match(person().sections.当前身份, /蓝海智能 · CEO/);
  assert.deepEqual(company().peopleLinks.map((link) => [link.personEntryId, link.personName, link.role]), [["person_1", "张三", "CEO"]]);
  assert.equal(audits.some((item) => item.type === "person.enrichment.local_entries_projection_read" && item.detail.operation === "person.mutation.read"), true);
  assert.equal(audits.some((item) => item.type === "state.full_state_write_fallback"), false);
  assert.equal(audits.some((item) => item.type === "person.enrichment.local_targeted_commit"), true);
});

test("person enrichment service can mutate through injected state adapter without direct full-state access", async () => {
  let state = {
    entries: [{
      id: "person_adapter",
      type: "人物",
      title: "赵六",
      personProfile: { dataStatus: "enriched", currentCompanies: [] },
      sections: {}
    }]
  };
  const service = createPersonEnrichmentService({
    readState: async () => { throw new Error("readState should not be called"); },
    writeState: async () => { throw new Error("writeState should not be called"); },
    personSourceEnrichmentStateAdapter: {
      readPersonMutation: async (entryId) => {
        const nextState = clone(state);
        const entries = nextState.entries;
        const index = entries.findIndex((entry) => entry.id === entryId);
        return { state: nextState, entries, index, entry: index >= 0 ? entries[index] : null };
      },
      writePersonMutation: async (mutation) => {
        state = clone(mutation.state);
      },
      readPersonState: async () => clone(state),
      readResponseState: async (fallbackState = null) => clone(fallbackState || state)
    },
    appendAuditEvent: async () => {},
    recordEntryVersionFromState: async () => {},
    now: () => "2026-01-01T00:00:00.000Z",
    id: (prefix, parts = []) => `${prefix}_${parts.join("_").replace(/\W+/g, "_")}`
  });

  const result = await service.createEnrichmentJob({
    entryId: "person_adapter",
    mode: "manual_text",
    text: "赵六 · CTO · 当前任职"
  });

  assert.equal(result.ok, true);
  assert.equal(state.entries[0].personEnrichmentJobs.length, 1);
  assert.equal(state.entries[0].personFacts.some((fact) => fact.factType === "current_role"), true);
  assert.equal(state.entries[0].personFacts.some((fact) => fact.status === "pending"), false);
});

test("person enrichment service keeps URL citation while gating its supplied text", async () => {
  let state = {
    entries: [{
      id: "person_url_text",
      type: "人物",
      title: "周七",
      personProfile: { currentCompanies: ["远山科技"] },
      sections: {}
    }]
  };
  const service = createPersonEnrichmentService({
    readState: async () => clone(state),
    writeState: async (next) => { state = clone(next); },
    readClientState: async () => clone(state),
    appendAuditEvent: async () => {},
    recordEntryVersionFromState: async () => {},
    now: () => "2026-01-01T00:00:00.000Z",
    id: (prefix, parts = []) => `${prefix}_${parts.join("_").replace(/\W+/g, "_")}`
  });

  const result = await service.createEnrichmentJob({
    entryId: "person_url_text",
    mode: "manual_url",
    url: "https://example.com/zhouqi",
    text: "远山科技 · CEO · 当前任职",
    title: "周七个人简介"
  });

  assert.equal(result.ok, true);
  assert.equal(state.entries[0].evidence[0].url, "https://example.com/zhouqi");
  assert.equal(state.entries[0].evidence[0].usagePolicy, "extractable");
  assert.equal(state.entries[0].personFacts[0].status, "accepted");
  assert.equal(state.entries[0].personFacts[0].value.sourceUrl, "https://example.com/zhouqi");
});

test("person enrichment service creates research plan evidence without external network", async () => {
  let state = {
    entries: [{
      id: "person_2",
      type: "人物",
      title: "李四",
      personProfile: { currentCompanies: ["深蓝应用"] },
      sections: {}
    }]
  };
  const service = createPersonEnrichmentService({
    readState: async () => clone(state),
    writeState: async (next) => { state = clone(next); },
    readClientState: async () => clone(state),
    appendAuditEvent: async () => {},
    recordEntryVersionFromState: async () => {},
    now: () => "2026-01-01T00:00:00.000Z",
    id: (prefix, parts = []) => `${prefix}_${parts.join("_").replace(/\W+/g, "_")}`
  });

  const result = await service.createEnrichmentJob({ entryId: "person_2", mode: "research_plan" });

  assert.equal(result.ok, true);
  assert.equal(state.entries[0].evidence.some((item) => item.title.includes("官网") || item.title.includes("简介")), true);
  assert.deepEqual(state.entries[0].personEnrichmentJobs[0].result.plan.goals.slice(0, 2), ["核验当前身份", "补全工作经历"]);
});

test("person enrichment service creates standalone person research queries without company", async () => {
  let state = {
    entries: [{
      id: "person_standalone",
      type: "人物",
      title: "王五",
      personProfile: {},
      sections: {}
    }]
  };
  const service = createPersonEnrichmentService({
    readState: async () => clone(state),
    writeState: async (next) => { state = clone(next); },
    readClientState: async () => clone(state),
    appendAuditEvent: async () => {},
    recordEntryVersionFromState: async () => {},
    now: () => "2026-01-01T00:00:00.000Z",
    id: (prefix, parts = []) => `${prefix}_${parts.join("_").replace(/\W+/g, "_")}`
  });

  const result = await service.createEnrichmentJob({ entryId: "person_standalone", mode: "research_plan" });

  assert.equal(result.ok, true);
  const titles = state.entries[0].evidence.map((item) => item.title);
  assert.equal(titles.length > 0, true);
  assert.equal(titles.some((title) => title.includes('""')), false);
  assert.equal(titles.some((title) => title.includes("王五") && title.includes("简介")), true);
});

test("person search clues enqueue the shared Deep Research worker when company context is resolved", async () => {
  const queued = [];
  const state = {
    entries: [
      {
        id: "person_deep",
        type: "人物",
        title: "孙天祥",
        personProfile: {
          currentTitle: "创始人兼 CEO",
          currentCompanies: ["Analemma"],
          companyRelations: [{
            companyEntryId: "company_deep",
            companyName: "Analemma",
            role: "创始人兼 CEO"
          }]
        }
      },
      {
        id: "company_deep",
        type: "公司",
        title: "Analemma",
        status: "已发布"
      }
    ],
    sources: [],
    drafts: [],
    pipeline: []
  };
  const service = createPersonEnrichmentService({
    readState: async () => state,
    writeState: async () => assert.fail("queued research should not write full state"),
    readClientState: async () => state,
    enqueuePersistedJob: async (jobId, job) => {
      queued.push({ jobId, job });
      return { status: "queued" };
    },
    appendAuditEvent: async () => {}
  });

  const result = await service.createEnrichmentJob({
    entryId: "person_deep",
    mode: "search",
    actor: "测试用户"
  });

  assert.equal(result.ok, true);
  assert.equal(result.queued, true);
  assert.equal(result.job.mode, "person_deep_research");
  assert.equal(queued[0].job.type, "person-ceo-enrichment");
  assert.equal(queued[0].job.payload.companyId, "company_deep");
});

test("person enrichment service stores URL-only source as accepted external link", async () => {
  let state = {
    entries: [{
      id: "person_3",
      type: "人物",
      title: "孙天祥",
      personProfile: { dataStatus: "enriched", currentCompanies: ["Analemma"] },
      sections: {}
    }]
  };
  const service = createPersonEnrichmentService({
    readState: async () => clone(state),
    writeState: async (next) => { state = clone(next); },
    readClientState: async () => clone(state),
    appendAuditEvent: async () => {},
    recordEntryVersionFromState: async () => {},
    now: () => "2026-01-01T00:00:00.000Z",
    id: (prefix, parts = []) => `${prefix}_${parts.join("_").replace(/\W+/g, "_")}`
  });

  const result = await service.createEnrichmentJob({
    entryId: "person_3",
    mode: "manual_url",
    url: "https://example.com/tianxiang-sun",
    title: "个人主页"
  });

  assert.equal(result.ok, true);
  assert.equal(state.entries[0].evidence[0].sourceType, "manual");
  assert.equal(state.entries[0].personFacts[0].factType, "external_link");
  assert.equal(state.entries[0].personFacts[0].status, "accepted");
  assert.match(state.entries[0].sections.外部链接, /个人主页/);
  assertTextFragment(state.entries[0].sections.外部链接, "example.com");
});
