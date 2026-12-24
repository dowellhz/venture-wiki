const test = require("node:test");
const assert = require("node:assert/strict");
const { createEventBus, EventBus } = require("../shared/event-bus.js");
const { ENTRY_EVENTS } = require("../shared/domain-events.js");
const { createEntryApprovalFinalizeService } = require("../entry/entry-approval-finalize-service.js");
const {
  COMPANY_PROFILE_CORE_SECTIONS
} = require("../shared-company/company-profile-section-contract.js");

test("EventBus publishes payloads to subscribers", async () => {
  const bus = createEventBus();
  const events = [];
  bus.on("entry:published", async (payload, meta) => {
    events.push({ payload, eventName: meta.eventName });
  });

  const result = await bus.emit("entry:published", { entryId: "entry1" });

  assert.equal(result.listenerCount, 1);
  assert.deepEqual(events, [{ payload: { entryId: "entry1" }, eventName: "entry:published" }]);
});

test("EventBus supports unsubscribe", async () => {
  const bus = new EventBus();
  let calls = 0;
  const unsubscribe = bus.on("draft:created", () => {
    calls += 1;
  });

  await bus.emit("draft:created");
  unsubscribe();
  await bus.emit("draft:created");

  assert.equal(calls, 1);
  assert.equal(bus.listenerCount("draft:created"), 0);
});

test("EventBus isolates failing subscribers", async () => {
  const failures = [];
  const calls = [];
  const bus = createEventBus({
    onError: async ({ eventName, error }) => {
      failures.push({ eventName, message: error.message });
    }
  });
  bus.on("entry:deleted", async () => {
    throw new Error("subscriber failed");
  });
  bus.on("entry:deleted", async (payload) => {
    calls.push(payload.entryId);
  });

  const result = await bus.emit("entry:deleted", { entryId: "entry1" });

  assert.equal(result.listenerCount, 2);
  assert.equal(result.results[0].status, "rejected");
  assert.deepEqual(calls, ["entry1"]);
  assert.deepEqual(failures, [{ eventName: "entry:deleted", message: "subscriber failed" }]);
});

test("EventBus validates subscriptions", () => {
  const bus = createEventBus();
  assert.throws(() => bus.on("", () => {}), /Event name is required/);
  assert.throws(() => bus.on("entry:published", null), /listener must be a function/);
});

test("entry approval finalize emits entry published events for subscribers", async () => {
  const bus = createEventBus();
  const auditEvents = [];
  const directAudits = [];
  const state = {
    entries: [{ id: "entry1", title: "测试公司", type: "公司" }],
    drafts: [{ id: "draft1", title: "测试公司", sourceIds: ["src1"] }],
    sources: [{ id: "src1", usedBy: [] }],
    pipeline: []
  };
  const repo = {
    findEntryById: (id) => state.entries.find((entry) => entry.id === id) || null,
    markSourcesUsedBy: () => {},
    updatePipelineForSourceTitles: () => {},
    removeDraftById: (id) => {
      state.drafts = state.drafts.filter((draft) => draft.id !== id);
    }
  };
  bus.on(ENTRY_EVENTS.PUBLISHED, async (event) => {
    auditEvents.push({ type: "draft.approve", entryId: event.entryId, draftId: event.draftId });
  });
  const service = createEntryApprovalFinalizeService({
    eventBus: bus,
    postPublishHooks: { runEntryPostPublishHooks: async () => ({}) },
    sanitizePublishedCompanyIntroAfterRegeneration: () => {},
    writeState: async () => {},
    appendAuditEvent: async (type) => directAudits.push(type)
  });

  const result = await service.finalizeApprovedDraft({
    state,
    repo,
    draft: state.drafts[0],
    normalizedDraft: { sourceIds: ["src1"] },
    payload: { autoApproved: true },
    reviewer: "tester",
    approvalLabel: "自动确认通过",
    entryId: "entry1",
    title: "测试公司",
    edited: false,
    approvalDecisions: []
  });

  assert.equal(result.ok, true);
  assert.deepEqual(auditEvents, [{ type: "draft.approve", entryId: "entry1", draftId: "draft1" }]);
  assert.deepEqual(directAudits, []);
});

test("entry approval finalize reapplies targeted remediation protection after sanitization", async () => {
  const baseline = {
    id: "entry1",
    title: "测试公司",
    type: "公司",
    summary: "原摘要",
    companyIntro: "原介绍",
    companyIntroData: {},
    sections: {
      公司定位: "原定位",
      产品与服务: "",
      经营进展: "原进展"
    },
    formattedSections: {},
    fieldEvidence: [],
    citations: {}
  };
  const entry = {
    ...baseline,
    sections: {
      公司定位: "",
      产品与服务: "可核验产品",
      经营进展: ""
    }
  };
  const state = {
    entries: [entry],
    drafts: [{ id: "draft1", title: "测试公司", sourceIds: [] }],
    sources: [],
    pipeline: [],
    companyTaxonomy: []
  };
  const service = createEntryApprovalFinalizeService({
    postPublishHooks: {
      runEntryPostPublishHooks: async () => {
        entry.summary = "发布后改写摘要";
        entry.sections.公司定位 = "";
        return {};
      }
    },
    sanitizePublishedCompanyIntroAfterRegeneration: (_state, _entryId, options = {}) => {
      if (options.integrityOnly) return;
      entry.companyIntro = "清理步骤改写介绍";
      entry.sections.经营进展 = "";
    },
    writeState: async () => {},
    appendAuditEvent: async () => {}
  });
  await service.finalizeApprovedDraft({
    state,
    repo: {
      findEntryById: () => entry,
      markSourcesUsedBy: () => {},
      updatePipelineForSourceTitles: () => {},
      removeDraftById: () => {}
    },
    draft: state.drafts[0],
    normalizedDraft: { sourceIds: [] },
    payload: {
      autoApproved: true,
      remediationPlan: { planId: "plan1", targetSections: ["产品与服务"] }
    },
    reviewer: "auto",
    approvalLabel: "自动确认通过",
    entryId: "entry1",
    title: "测试公司",
    edited: false,
    approvalDecisions: [],
    targetedRemediationBaseline: baseline,
    companyProfileV2Options: { mode: "write" }
  });
  assert.equal(entry.summary, "原摘要");
  assert.equal(entry.companyIntro, "原介绍");
  assert.equal(entry.sections.公司定位, "原定位");
  assert.equal(entry.sections.经营进展, "原进展");
  assert.equal(entry.sections.产品与服务, "可核验产品");
});

test("entry approval finalize converges normal company updates after post-publish hooks", async () => {
  const entry = {
    id: "entry1",
    title: "测试公司",
    type: "公司",
    updatedAt: "2026-07-26T00:00:00.000Z",
    companyIntroData: {
      positioning: { content: "企业软件平台" },
      progress: { content: "已完成产品发布" }
    },
    sections: {
      公司简介: "提供企业软件服务"
    }
  };
  const state = {
    entries: [entry],
    drafts: [{ id: "draft1", title: "测试公司", sourceIds: [] }],
    sources: [],
    pipeline: [],
    companyTaxonomy: []
  };
  const service = createEntryApprovalFinalizeService({
    postPublishHooks: {
      runEntryPostPublishHooks: async () => {
        entry.directoryCategoryClassification = {
          method: "ai",
          categories: [{ level1: "企业服务", level2: "SaaS" }]
        };
        entry.sections.投资领域 = "企业服务 / SaaS";
        return {};
      }
    },
    sanitizePublishedCompanyIntroAfterRegeneration: () => {
      delete entry.sections.公司定位;
      delete entry.sections.产品与服务;
      delete entry.sections.经营进展;
    },
    writeState: async () => {},
    appendAuditEvent: async () => {}
  });

  await service.finalizeApprovedDraft({
    state,
    repo: {
      findEntryById: () => entry,
      markSourcesUsedBy: () => {},
      updatePipelineForSourceTitles: () => {},
      removeDraftById: () => {}
    },
    draft: state.drafts[0],
    normalizedDraft: { sourceIds: [] },
    payload: { autoApproved: true },
    reviewer: "auto",
    approvalLabel: "自动确认通过",
    entryId: "entry1",
    title: "测试公司",
    edited: false,
    approvalDecisions: [],
    companyProfileV2Options: { mode: "write" }
  });

  assert.deepEqual(
    Object.keys(entry.sections).slice(0, COMPANY_PROFILE_CORE_SECTIONS.length),
    COMPANY_PROFILE_CORE_SECTIONS
  );
  assert.equal(entry.sections.公司定位, "企业软件平台");
  assert.match(entry.sections.经营进展, /已完成产品发布/);
  assert.deepEqual(entry.companyProfile.business.investmentFields, ["企业服务 / SaaS"]);
});

test("entry approval finalize classifies the final company content before persistence", async () => {
  const calls = [];
  const entry = {
    id: "entry_final_category",
    title: "最终分类公司",
    type: "公司",
    summary: "中间态摘要",
    sections: { 公司简介: "中间态简介" },
    updatedAt: "2026-07-27T00:00:00.000Z"
  };
  const state = {
    entries: [entry],
    drafts: [{ id: "draft_final_category", sourceIds: [] }],
    sources: [],
    pipeline: [],
    companyTaxonomy: []
  };
  const service = createEntryApprovalFinalizeService({
    postPublishHooks: {
      runEntryPostPublishHooks: async ({ context }) => {
        calls.push(["post-publish", context.deferCompanyDirectoryClassification]);
        return {};
      },
      runCompanyDirectoryClassificationHook: async ({ company }) => {
        calls.push(["classification", company.summary]);
        company.directoryCategoryClassification = {
          method: "ai",
          categories: [{ level1: "企业服务", level2: "SaaS" }]
        };
      }
    },
    sanitizePublishedCompanyIntroAfterRegeneration: () => {},
    synchronizePublishedCompanyEvidence: ({ entry: target }) => {
      target.summary = "最终证据同步后的 SaaS 摘要";
      calls.push(["evidence", target.summary]);
    },
    writeState: async () => {
      calls.push(["persist", entry.summary]);
    },
    appendAuditEvent: async () => {}
  });

  await service.finalizeApprovedDraft({
    state,
    repo: {
      findEntryById: () => entry,
      getEntrySources: () => [],
      markSourcesUsedBy: () => {},
      updatePipelineForSourceTitles: () => {},
      removeDraftById: () => {}
    },
    draft: state.drafts[0],
    normalizedDraft: { sourceIds: [] },
    payload: { autoApproved: true },
    reviewer: "auto",
    approvalLabel: "自动确认通过",
    entryId: entry.id,
    title: entry.title,
    edited: false,
    approvalDecisions: []
  });

  assert.deepEqual(calls, [
    ["post-publish", true],
    ["evidence", "最终证据同步后的 SaaS 摘要"],
    ["classification", "最终证据同步后的 SaaS 摘要"],
    ["persist", "最终证据同步后的 SaaS 摘要"]
  ]);
});

test("entry approval finalize defers company classification for repository commits", async () => {
  let classifications = 0;
  const entry = {
    id: "entry_deferred_category",
    title: "待最终提交分类公司",
    type: "公司",
    summary: "主营工业软件",
    sections: { 公司简介: "工业软件开发商" }
  };
  const state = {
    entries: [entry],
    drafts: [{ id: "draft_deferred_category", sourceIds: [] }],
    sources: [],
    pipeline: [],
    companyTaxonomy: []
  };
  const service = createEntryApprovalFinalizeService({
    postPublishHooks: {
      runEntryPostPublishHooks: async () => ({}),
      runCompanyDirectoryClassificationHook: async () => {
        classifications += 1;
      }
    },
    sanitizePublishedCompanyIntroAfterRegeneration: () => {},
    synchronizePublishedCompanyEvidence: () => {},
    writeState: async () => {},
    appendAuditEvent: async () => {}
  });

  await service.finalizeApprovedDraft({
    state,
    repo: {
      findEntryById: () => entry,
      getEntrySources: () => [],
      markSourcesUsedBy: () => {},
      updatePipelineForSourceTitles: () => {},
      removeDraftById: () => {}
    },
    draft: state.drafts[0],
    normalizedDraft: { sourceIds: [] },
    payload: { autoApproved: true },
    options: { deferCompanyDirectoryClassificationUntilCommitted: true },
    reviewer: "auto",
    approvalLabel: "自动确认通过",
    entryId: entry.id,
    title: entry.title,
    edited: false,
    approvalDecisions: []
  });

  assert.equal(classifications, 0);
});

test("named subscribers can be delivered independently while ordinary emit preserves all subscribers", async () => {
  const bus = createEventBus(); const calls = [];
  bus.on("published", () => calls.push("internal"), { id: "internal", replaySafe: true });
  const off = bus.on("published", () => calls.push("external"), { id: "external" });
  assert.deepEqual(bus.getSubscribers("published"), [{ id: "internal", replaySafe: true }, { id: "external", replaySafe: false }]);
  assert.throws(() => bus.on("published", () => {}, { id: "external" }), /Duplicate/);
  await bus.emit("published", {}, { subscriberId: "internal" });
  assert.deepEqual(calls, ["internal"]);
  await bus.emit("published");
  assert.deepEqual(calls, ["internal", "internal", "external"]);
  off();
  await assert.rejects(bus.emit("published", {}, { subscriberId: "external" }), /unavailable/);
});
