const test = require("node:test");
const assert = require("node:assert/strict");
const { createIngestResultPersistenceService } = require("../ingest/ingest-result-persistence-service.js");

function createState(overrides = {}) {
  return {
    entries: [],
    drafts: [],
    sources: [],
    pipeline: [],
    ...overrides
  };
}

function createResult(id = "one", autoApproval = null) {
  return {
    source: { id: `src_${id}`, title: `source ${id}` },
    draft: { id: `draft_${id}`, title: `draft ${id}`, type: "公司" },
    pipelineItem: { id: `pipe_${id}`, title: `pipeline ${id}` },
    autoApproval
  };
}

function createAuditRecorder(events = []) {
  return {
    record: async (type, detail = {}) => {
      events.push({ type, detail });
    }
  };
}

function createRepository(overrides = {}) {
  return {
    mode: "repository",
    commitResults: async () => ({ ok: true }),
    commitApproval: async () => ({ ok: true }),
    readResponseState: async (state) => state,
    ...overrides
  };
}

function createLocalRepository({ latestState = null, saveState = async () => {} } = {}) {
  return {
    mode: "local",
    readResponseState: async (state) => state,
    reloadState: async () => latestState,
    saveState
  };
}

test("ingest result persistence commits repository-backed unapproved results", async () => {
  const result = createResult("repo");
  const committed = [];
  const service = createIngestResultPersistenceService({
    ingestStateRepository: createRepository({
      commitResults: async (results) => {
        committed.push(...results);
        return { ok: true };
      },
      readResponseState: async () => ({ entries: [{ id: "entry_client" }], drafts: [], sources: [], pipeline: [] })
    }),
    approveGeneratedDraft: async () => null,
    audit: createAuditRecorder()
  });

  const persisted = await service.persistIngestResultsWithStaleRetry({
    state: createState(),
    ingestResults: [result]
  });

  assert.deepEqual(committed, [result]);
  assert.deepEqual(persisted.state.entries, [{ id: "entry_client" }]);
  assert.equal(persisted.ingestResults[0], result);
});

test("ingest result persistence skips full response state for background jobs", async () => {
  let responseReads = 0;
  const result = createResult("background");
  const service = createIngestResultPersistenceService({
    ingestStateRepository: createRepository({
      readResponseState: async () => {
        responseReads += 1;
        return { entries: [{ id: "full_client_state" }] };
      }
    }),
    approveGeneratedDraft: async () => null,
    audit: createAuditRecorder()
  });

  const persisted = await service.persistIngestResultsWithStaleRetry({
    state: createState(),
    ingestResults: [result],
    includeResponseState: false
  });

  assert.equal(responseReads, 0);
  assert.equal(persisted.state, null);
  assert.equal(persisted.ingestResults[0], result);
});

test("ingest result persistence commits auto-approved results without full-state writes", async () => {
  const result = createResult("approved", {
    ok: true,
    entryId: "entry_approved",
    entryTitle: "Approved"
  });
  result.draft.sourceIds = ["src_approved", "src_support"];
  const state = createState({
    entries: [{ id: "entry_approved", type: "公司", title: "Approved", sourceIds: result.draft.sourceIds }],
    sources: [
      result.source,
      { id: "src_support", title: "support" },
      { id: "src_unrelated", title: "unrelated" }
    ]
  });
  const commits = [];
  const classifications = [];
  const service = createIngestResultPersistenceService({
    ingestStateRepository: createRepository({
      commitResults: async () => {
        throw new Error("draft-only commit should not be called");
      },
      commitApproval: async (payload) => {
        commits.push(payload);
        return { ok: true, entryId: "entry_existing", mergedIntoEntryId: "entry_existing", publicationVersion: { ok: true, id: "version-existing", entryId: "entry_existing", versionNo: 2 } };
      },
      readResponseState: async () => ({ entries: [{ id: "entry_approved" }], drafts: [], sources: [], pipeline: [] })
    }),
    approveGeneratedDraft: async () => null,
    refreshCommittedCompanyDirectoryClassification: async (payload) => {
      classifications.push(payload);
      return { ok: true, pending: false };
    },
    audit: createAuditRecorder()
  });

  const persisted = await service.persistIngestResultsWithStaleRetry({
    state,
    ingestResults: [result],
    forceApprove: true,
    options: { uploader: "融资雷达后台" }
  });

  assert.equal(commits.length, 1);
  assert.deepEqual(commits[0].sources.map((source) => source.id), ["src_approved", "src_support"]);
  assert.deepEqual(commits[0].pipeline, [result.pipelineItem]);
  assert.equal(persisted.ingestResults[0].autoApproval.entryId, "entry_existing");
  assert.equal(persisted.ingestResults[0].autoApproval.repositoryBacked, true);
  assert.equal(persisted.ingestResults[0].autoApproval.publicationVersion.id, "version-existing");
  assert.equal(persisted.ingestResults[0].autoApproval.directoryClassificationPending, false);
  assert.deepEqual(classifications, [{
    entryId: "entry_existing",
    actor: "融资雷达后台",
    draftId: "draft_approved"
  }]);
});

test("ingest result persistence keeps committed publication successful while final classification retries", async () => {
  const result = createResult("classification_retry", {
    ok: true,
    entryId: "entry_generated",
    entryTitle: "待重试公司"
  });
  const state = createState({
    entries: [{ id: "entry_generated", type: "公司", title: "待重试公司" }],
    sources: [result.source]
  });
  const service = createIngestResultPersistenceService({
    ingestStateRepository: createRepository({
      commitApproval: async () => ({ ok: true, entryId: "entry_committed" })
    }),
    approveGeneratedDraft: async () => null,
    refreshCommittedCompanyDirectoryClassification: async () => {
      throw new Error("classification temporarily unavailable");
    },
    audit: createAuditRecorder()
  });

  const persisted = await service.persistIngestResultsWithStaleRetry({
    state,
    ingestResults: [result],
    options: { actor: "自动入库" }
  });

  assert.equal(persisted.ingestResults[0].autoApproval.entryId, "entry_committed");
  assert.equal(persisted.ingestResults[0].autoApproval.directoryClassificationPending, true);
  assert.equal(persisted.ingestResults[0].autoApproval.repositoryBacked, true);
});

test("ingest result persistence replays generated records after stale state write", async () => {
  const context = { modelCallBudget: {}, signal: new AbortController().signal };
  const auditEvents = [];
  const initial = createState();
  const latest = createState({ entries: [{ id: "entry_existing", status: "已发布" }] });
  let writeCalls = 0;
  const service = createIngestResultPersistenceService({
    ingestStateRepository: createLocalRepository({
      latestState: latest,
      saveState: async (state) => {
        writeCalls += 1;
        if (writeCalls === 1) throw new Error("State changed during long-running task");
        assert.equal(state, latest);
      }
    }),
    approveGeneratedDraft: async (state, draft, _options, receivedContext) => {
      assert.equal(receivedContext, context);
      state.drafts = state.drafts.filter((item) => item.id !== draft.id);
      state.entries.unshift({ ...draft, id: "entry_replayed", status: "已发布" });
      return { ok: true, entryId: "entry_replayed", entryTitle: draft.title };
    },
    audit: createAuditRecorder(auditEvents)
  });

  const persisted = await service.persistIngestResultsWithStaleRetry({
    state: initial,
    context,
    ingestResults: [createResult("retry", { ok: true, entryId: "entry_original" })],
    options: { reviewer: "测试用户" },
    auditType: "materials.ingest.stale_retry",
    auditDetail: { actor: "测试用户" }
  });

  assert.equal(writeCalls, 2);
  assert.equal(persisted.state, latest);
  assert.equal(latest.sources[0].id, "src_retry");
  assert.equal(latest.pipeline[0].id, "pipe_retry");
  assert.equal(latest.drafts.length, 0);
  assert.equal(latest.entries[0].id, "entry_replayed");
  assert.equal(latest.entries[1].id, "entry_existing");
  assert.equal(persisted.ingestResults[0].autoApproval.entryId, "entry_replayed");
  assert.equal(auditEvents.some((event) => event.type === "materials.ingest.stale_retry"), true);
});

test("ingest result persistence queues async lint only after state write succeeds", async () => {
  const calls = [];
  const service = createIngestResultPersistenceService({
    ingestStateRepository: createLocalRepository({
      latestState: createState(),
      saveState: async () => {
        calls.push("write");
      }
    }),
    approveGeneratedDraft: async () => null,
    enqueueAutoLintJob: async (lint) => {
      calls.push(`lint:${lint.jobId}`);
      return { ok: true, async: true, queued: true, jobId: lint.jobId, status: "queued" };
    },
    audit: createAuditRecorder()
  });
  const result = createResult("lint", {
    ok: true,
    entryId: "entry_lint",
    lint: {
      ok: true,
      async: true,
      pending: true,
      jobId: "job_wiki_lint_entry_lint",
      payload: { actor: "测试用户" }
    }
  });

  const persisted = await service.persistIngestResultsWithStaleRetry({
    state: createState(),
    ingestResults: [result]
  });

  assert.deepEqual(calls, ["write", "lint:job_wiki_lint_entry_lint"]);
  assert.equal(persisted.ingestResults[0].autoApproval.lint.queued, true);
  assert.equal(persisted.ingestResults[0].autoApproval.lint.pending, false);
  assert.equal(persisted.ingestResults[0].autoApproval.lint.payload, undefined);
});

test("ingest result persistence enforces approved entry content before a full-state write", async () => {
  const calls = [];
  const result = createResult("summary", {
    ok: true,
    entryId: "entry_summary",
    entryTitle: "黎曼动力"
  });
  const state = createState({
    entries: [{ id: "entry_summary", type: "公司", title: "黎曼动力", summary: "污染摘要" }]
  });
  const service = createIngestResultPersistenceService({
    ingestStateRepository: createLocalRepository({
      latestState: state,
      saveState: async (writtenState) => {
        calls.push("write");
        assert.equal(writtenState.entries[0].summary, "干净摘要");
      }
    }),
    approveGeneratedDraft: async () => null,
    enforceApprovedIngestEntries: (targetState) => {
      targetState.entries[0].summary = "干净摘要";
      return [{ entryId: "entry_summary", field: "summary" }];
    },
    audit: createAuditRecorder()
  });

  await service.persistIngestResultsWithStaleRetry({ state, ingestResults: [result] });

  assert.deepEqual(calls, ["write"]);
});

test("leased ingest saves the generated body before publication and does not save pending drafts twice", async () => {
  const lease = { jobId: "job", leaseId: "lease" };
  const approved = createResult("owned", { ok: true, entryId: "entry_owned" });
  const pending = createResult("pending");
  const calls = [];
  const service = createIngestResultPersistenceService({
    ingestStateRepository: createRepository({
      commitResults: async (results, options) => {
        calls.push("save");
        assert.deepEqual(results, [approved, pending]);
        assert.deepEqual(options.executionLease, lease);
        return { ok: true };
      },
      commitApproval: async payload => {
        calls.push("publish");
        assert.deepEqual(payload.executionLease, lease);
        return { ok: true, entryId: "entry_owned" };
      }
    }),
    audit: createAuditRecorder()
  });
  await service.persistIngestResultsWithStaleRetry({
    state: createState({ entries: [{ id: "entry_owned" }] }),
    ingestResults: [approved, pending], options: { executionLease: lease }
  });
  assert.deepEqual(calls, ["save", "publish"]);
});

test("lost execution retains draft reference and prevents publication and lint dispatch", async () => {
  const calls = [];
  const service = createIngestResultPersistenceService({
    ingestStateRepository: createRepository({
      commitResults: async () => ({ ok: false, code: "JOB_EXECUTION_LEASE_LOST", error: "lost", retainedDraftId: "late" }),
      commitApproval: async () => { calls.push("publish"); }
    }),
    enqueueAutoLintJob: async () => { calls.push("lint"); },
    audit: createAuditRecorder()
  });
  await assert.rejects(service.persistIngestResultsWithStaleRetry({
    state: createState(),
    ingestResults: [createResult("lost", { ok: true, entryId: "entry", lint: { async: true, pending: true, jobId: "lint" } })],
    options: { executionLease: { jobId: "job", leaseId: "old" } }
  }), error => error.code === "JOB_EXECUTION_LEASE_LOST" && error.retainedDraftId === "late");
  assert.deepEqual(calls, []);
});

test("lease loss after saving leaves the saved draft and stops post-publication work", async () => {
  const calls = [];
  const service = createIngestResultPersistenceService({
    ingestStateRepository: createRepository({
      commitResults: async () => { calls.push("saved"); return { ok: true }; },
      commitApproval: async () => ({ ok: false, code: "JOB_EXECUTION_LEASE_LOST", error: "lost" })
    }),
    refreshCommittedCompanyDirectoryClassification: async () => { calls.push("classify"); },
    audit: createAuditRecorder()
  });
  await assert.rejects(service.persistIngestResultsWithStaleRetry({
    state: createState({ entries: [{ id: "entry" }] }),
    ingestResults: [createResult("lost", { ok: true, entryId: "entry" })],
    options: { executionLease: { jobId: "job", leaseId: "old" } }
  }), { code: "JOB_EXECUTION_LEASE_LOST" });
  assert.deepEqual(calls, ["saved"]);
});

test("pre-publication retention and final publication share the same approved input", async () => {
  const result = createResult("receipt", { ok: true, entryId: "entry", publicationEffects: { version: 1, effects: [] } });
  const state = createState({ entries: [{ id: "entry", sourceIds: [result.source.id] }], sources: [result.source] });
  let retentionInput, commitInput;
  const service = createIngestResultPersistenceService({ ingestStateRepository: createRepository({
    commitResults: async (_results, options) => { retentionInput = options.publicationInputs[result.draft.id]; return { ok: true }; },
    commitApproval: async payload => { commitInput = payload; return { ok: true, entryId: "entry" }; }
  }), audit: createAuditRecorder() });
  await service.persistIngestResultsWithStaleRetry({ state, ingestResults: [result], options: { executionLease: { jobId: "job", leaseId: "owner" } } });
  assert.deepEqual(retentionInput, commitInput);
  assert.equal(retentionInput.entry, state.entries[0]);
});

test("analysis-stage retention keeps its public results/options contract before approval exists", async () => {
  const results = [createResult("analysis")], lease = { jobId: "job", leaseId: "owner" };
  let actualResults, actualOptions;
  const service = createIngestResultPersistenceService({ ingestStateRepository: createRepository({
    commitResults: async (items, options) => { actualResults = items; actualOptions = options; return { ok: true }; }
  }), audit: createAuditRecorder() });
  assert.equal((await service.retainGeneratedResults(results, { executionLease: lease })).ok, true);
  assert.equal(actualResults, results);
  assert.equal(actualOptions.executionLease, lease);
  assert.deepEqual(actualOptions.publicationInputs, {});
});
