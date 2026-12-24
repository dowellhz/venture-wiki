const assert = require("node:assert/strict");
const test = require("node:test");
const { createApiRouteTestbed } = require("./helpers/api-route.js");

test("api router exposes report research graph", async () => {
  const testbed = createApiRouteTestbed({
    researchGraphService: {
      getReportGraph: async (entryId) => ({
        ok: true,
        entryId,
        nodes: [{ id: "rgn_1", type: "report", label: "报告" }],
        edges: []
      })
    }
  });
  const { payload, res } = await testbed.handle("/api/research-graph/report?entryId=entry_1");

  assert.equal(res.statusCode, 200);
  assert.equal(payload.ok, true);
  assert.equal(payload.entryId, "entry_1");
  assert.equal(payload.nodes[0].type, "report");
});

test("legacy report graph endpoint prefers the content relation adapter", async () => {
  const testbed = createApiRouteTestbed({
    contentRelationService: {
      getEntityGraph: async () => ({
        ok: true,
        nodes: [{ id: "relation_node", type: "report" }],
        edges: [{ id: "relation_edge" }]
      })
    },
    researchGraphService: {
      getReportGraph: async () => {
        throw new Error("legacy graph should not be read");
      }
    }
  });

  const { payload } = await testbed.handle("/api/research-graph/report?entryId=entry_1");

  assert.equal(payload.adapter, "content_relation");
  assert.equal(payload.edges[0].id, "relation_edge");
});

test("api router exposes research graph knowledge candidates", async () => {
  const testbed = createApiRouteTestbed({
    researchGraphService: {
      getKnowledgeRelationCandidates: async (options) => ({
        ok: true,
        options,
        candidates: [{ from: "机器人", to: "人形机器人", relation: "contains" }]
      })
    }
  });
  const { payload, res } = await testbed.handle("/api/research-graph/knowledge-candidates?limit=8");

  assert.equal(res.statusCode, 200);
  assert.equal(payload.ok, true);
  assert.equal(payload.options.limit, "8");
  assert.equal(payload.candidates[0].to, "人形机器人");
});

test("api router confirms research graph knowledge candidate", async () => {
  const testbed = createApiRouteTestbed({
    readBodyJson: async () => ({ candidate: { from: "机器人", to: "人形机器人", relation: "contains" } }),
    researchGraphService: {
      confirmKnowledgeRelationCandidate: async (candidate, options) => ({
        ok: true,
        candidate,
        actor: options.actor
      })
    }
  });
  const { payload, res } = await testbed.handle("/api/research-graph/knowledge-candidates/confirm", { method: "POST" });

  assert.equal(res.statusCode, 200);
  assert.equal(payload.ok, true);
  assert.equal(payload.candidate.to, "人形机器人");
  assert.equal(payload.actor, "tester");
});

test("api router ignores research graph knowledge candidate", async () => {
  const testbed = createApiRouteTestbed({
    readBodyJson: async () => ({ candidate: { from: "机器人", to: "人形机器人", relation: "contains" } }),
    researchGraphService: {
      ignoreKnowledgeRelationCandidate: async (candidate, options) => ({
        ok: true,
        candidate,
        actor: options.actor
      })
    }
  });
  const { payload, res } = await testbed.handle("/api/research-graph/knowledge-candidates/ignore", { method: "POST" });

  assert.equal(res.statusCode, 200);
  assert.equal(payload.ok, true);
  assert.equal(payload.candidate.to, "人形机器人");
  assert.equal(payload.actor, "tester");
});

test("api router leaves graph rebuild after draft approval to domain event subscribers", async () => {
  const rebuildCalls = [];
  const relationCalls = [];
  const lintCalls = [];
  const testbed = createApiRouteTestbed({
    authService: { requireAuth: async () => ({ username: "admin", role: "admin" }) },
    readBodyJson: async () => ({ draftId: "draft_1", reviewer: "审核人" }),
    readState: async () => ({ entries: [{ id: "entry_1", title: "行业报告", type: "行业", status: "已发布" }] }),
    readClientState: async () => ({ entries: [{ id: "entry_1", title: "行业报告" }] }),
    writeState: async () => {},
    entryWorkflowService: {
      approveDraft: async (payload) => ({ ok: true, entryId: "entry_1", approvedDraftId: payload.draftId })
    },
    wikiLintService: {
      runLint: async (options) => {
        lintCalls.push(options);
        return { ok: true, findings: [] };
      }
    },
    researchGraphService: {
      rebuildReportGraph: async (entryId, options) => {
        rebuildCalls.push({ entryId, actor: options.actor });
        return { ok: true, entryId, nodes: 3, edges: 2, mentions: 1 };
      }
    },
    contentRelationService: {
      enqueueEntry: async (entryId, options) => {
        relationCalls.push({ entryId, actor: options.actor });
        return { ok: true, task: { ownerId: entryId, status: "pending" } };
      }
    }
  });
  const { payload, res } = await testbed.handle("/api/drafts/approve", { method: "POST" });

  assert.equal(res.statusCode, 200);
  assert.equal(payload.ok, true);
  assert.deepEqual(rebuildCalls, []);
  assert.deepEqual(relationCalls, []);
  assert.deepEqual(lintCalls, [{ actor: "draft.approve", entryIds: ["entry_1"] }]);
  assert.equal(payload.researchGraph, undefined);
});

test("api router keeps automated draft approval lint deterministic and targeted", async () => {
  const lintCalls = [];
  const testbed = createApiRouteTestbed({
    authService: { requireAuth: async () => ({ username: "admin", role: "admin" }) },
    readBodyJson: async () => ({ draftId: "draft_auto", autoApproved: true }),
    entryWorkflowService: {
      approveDraft: async () => ({ ok: true, entryId: "entry_auto" })
    },
    wikiLintService: {
      runLint: async (options) => {
        lintCalls.push(options);
        return { ok: true, findings: [] };
      }
    }
  });

  const { payload } = await testbed.handle("/api/drafts/approve", { method: "POST" });

  assert.equal(payload.ok, true);
  assert.deepEqual(lintCalls, [{
    actor: "draft.approve",
    entryIds: ["entry_auto"],
    aiReview: false,
    skipRemediation: true
  }]);
});

test("draft approval API converts legacy full state into a compact state patch", async () => {
  let requestPayload;
  const testbed = createApiRouteTestbed({
    authService: { requireAuth: async () => ({ username: "admin", role: "admin" }) },
    readBodyJson: async () => ({ draftId: "draft_compact" }),
    entryWorkflowService: {
      approveDraft: async (payload) => {
        requestPayload = payload;
        return {
          ok: true,
          entryId: "entry_compact",
          sourceIds: ["source_compact"],
          state: {
            entries: [
              { id: "entry_compact", title: "Compact" },
              ...Array.from({ length: 10_000 }, (_, index) => ({ id: `unused_entry_${index}` }))
            ],
            drafts: [],
            sources: [
              { id: "source_compact", title: "Compact source", verified: "自动确认通过" },
              { id: "unused_source", title: "Unused source" }
            ],
            pipeline: [
              { id: "pipeline_compact", title: "Compact source", status: "已发布" },
              { id: "unused_pipeline", title: "Unused source", status: "待处理" }
            ]
          }
        };
      }
    },
    wikiLintService: { runLint: async () => ({ ok: true, findings: [] }) }
  });

  const { payload } = await testbed.handle("/api/drafts/approve", { method: "POST" });

  assert.equal(requestPayload.responseMode, "compact");
  assert.equal(payload.state, undefined);
  assert.deepEqual(payload.statePatch.remove.drafts, ["draft_compact"]);
  assert.equal(payload.statePatch.upsert.entries[0].id, "entry_compact");
  assert.equal(payload.statePatch.upsert.sources[0].id, "source_compact");
  assert.equal(payload.statePatch.upsert.pipeline[0].id, "pipeline_compact");
  assert.equal(JSON.stringify(payload).includes("unused_entry_9999"), false);
});

test("draft auto-fix API converts legacy full state into a compact state patch", async () => {
  let requestPayload;
  const testbed = createApiRouteTestbed({
    authService: { requireAuth: async () => ({ username: "admin", role: "admin" }) },
    readBodyJson: async () => ({ draftId: "draft_fix" }),
    entryWorkflowService: {
      autoFixDraft: async (payload) => {
        requestPayload = payload;
        return {
          ok: true,
          changed: true,
          state: {
            drafts: [{ id: "draft_fix", summary: "fixed", sourceIds: ["source_fix"] }],
            sources: [{ id: "source_fix" }],
            entries: Array.from({ length: 10_000 }, (_, index) => ({ id: `unused_${index}` }))
          }
        };
      }
    }
  });

  const { payload } = await testbed.handle("/api/drafts/auto-fix", { method: "POST" });

  assert.equal(requestPayload.responseMode, "compact");
  assert.equal(payload.state, undefined);
  assert.equal(payload.statePatch.upsert.drafts[0].summary, "fixed");
  assert.equal(payload.statePatch.upsert.sources[0].id, "source_fix");
  assert.equal(JSON.stringify(payload).includes("unused_9999"), false);
});

test("api router exposes local-only internal research search", async () => {
  const testbed = createApiRouteTestbed({
    readBodyJson: async () => ({ subject: "世界模型", queries: ["世界模型 行业"] }),
    internalResearchSearchProxyUrl: "",
    crawlerService: {
      fetchConfiguredSearchInfo: async (subject, queries) => ({
        urls: ["https://example.com/report"],
        pages: [{
          url: "https://example.com/report",
          title: `${subject}报告`,
          query: queries[0].query,
          rawText: "世界模型行业正文",
          searchSummary: "摘要"
        }],
        providers: ["test"]
      })
    }
  });
  const { payload, res } = await testbed.handle("/api/internal/research-search", {
    method: "POST",
    socket: { remoteAddress: "127.0.0.1" }
  });

  assert.equal(res.statusCode, 200);
  assert.equal(payload.ok, true);
  assert.equal(payload.pages[0].url, "https://example.com/report");
  assert.equal(payload.providers[0], "test");
});

test("api router rejects non-local internal research search", async () => {
  const testbed = createApiRouteTestbed({
    readBodyJson: async () => ({}),
    crawlerService: { fetchConfiguredSearchInfo: async () => ({ pages: [] }) }
  });
  const { res } = await testbed.handle("/api/internal/research-search", {
    method: "POST",
    socket: { remoteAddress: "203.0.113.10" }
  });

  assert.equal(res.statusCode, 403);
});

test("internal research search fails closed when its worker proxy is unavailable", async () => {
  let localFallbackCalls = 0;
  const testbed = createApiRouteTestbed({
    readBodyJson: async () => ({ subject: "世界模型", queries: ["世界模型 行业"] }),
    internalResearchSearchProxyUrl: "http://127.0.0.1:1/api/internal/research-search",
    crawlerService: {
      fetchConfiguredSearchInfo: async () => {
        localFallbackCalls += 1;
        return { pages: [] };
      }
    }
  });
  const { payload, res } = await testbed.handle("/api/internal/research-search", {
    method: "POST",
    socket: { remoteAddress: "127.0.0.1" }
  });

  assert.equal(res.statusCode, 503);
  assert.equal(payload.ok, false);
  assert.match(payload.error, /worker 暂不可用/);
  assert.equal(localFallbackCalls, 0);
});
