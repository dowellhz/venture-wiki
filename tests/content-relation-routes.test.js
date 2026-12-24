"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  canReadRelationMetrics,
  createContentRelationRoutes
} = require("../routes/content-relation-routes.js");
const { createApiRouteTestbed } = require("./helpers/api-route.js");
const { createMockResponse, parseJsonBody } = require("./helpers/http.js");
const { createEntryVersionRoutes } = require("../routes/entry-version-routes.js");
const { json } = require("../shared/http-utils.js");

test("content relation dispatcher matches the exact method and pathname", async () => {
  const calls = [];
  const routes = createContentRelationRoutes({
    json,
    logApi: (method, pathname) => calls.push(`${method} ${pathname}`),
    contentRelationService: {
      getEntityRelations: async () => ({ ok: true, outgoing: [], incoming: [] })
    }
  });
  const matchedResponse = createMockResponse();
  const unmatchedResponse = createMockResponse();
  const url = new URL("http://localhost/api/content-relations/entity");

  const matched = await routes.handle({ method: "GET" }, matchedResponse, url);
  const unmatched = await routes.handle({ method: "POST" }, unmatchedResponse, url);

  assert.equal(matched, true);
  assert.equal(unmatched, false);
  assert.deepEqual(calls, ["GET /api/content-relations/entity"]);
});

test("api exposes content relations for a canonical entity", async () => {
  const testbed = createApiRouteTestbed({
    contentRelationService: {
      getEntityRelations: async (options) => ({
        ok: true,
        options,
        outgoing: [{ predicate: "report_mentions_company" }],
        incoming: []
      })
    }
  });

  const { payload, res } = await testbed.handle("/api/content-relations/entity?refType=wiki_entry&refId=entry_1&limit=20");

  assert.equal(res.statusCode, 200);
  assert.equal(payload.ok, true);
  assert.deepEqual(payload.options, {
    refType: "wiki_entry",
    refId: "entry_1",
    includeInactive: false,
    includeEvidenceDetails: false,
    limit: "20",
    offset: 0,
    groupLimit: 20,
    groupOffsets: {
      entity_fact: 0,
      related_content: 0,
      incoming_content: 0
    }
  });
});

test("relation feedback reads and writes through the Retrieval contract service", async () => {
  const calls = [];
  const contentRelationService = {
    getEntityRelations: async () => ({ ok: true, outgoing: [], incoming: [] }),
    listFeedback: async (message) => {
      calls.push(["list", message]);
      return [{ id: "feedback_1" }];
    },
    recordFeedback: async (message) => {
      calls.push(["record", message]);
      return { ok: true, feedback: message };
    }
  };
  const testbed = createApiRouteTestbed({
    authService: { requireAuth: async () => ({ username: "admin" }) },
    readBodyJson: async (req) => req.body,
    contentRelationService
  });

  const read = await testbed.handle(
    "/api/content-relations/entity?refType=wiki_entry&refId=entry_1"
  );
  const write = await testbed.handle("/api/content-relations/feedback", {
    method: "POST",
    body: {
      relationId: "relation_1",
      ownerRefType: "wiki_entry",
      ownerRefId: "entry_1",
      decision: "confirm"
    }
  });

  assert.deepEqual(read.payload.feedback, [{ id: "feedback_1" }]);
  assert.equal(write.payload.ok, true);
  assert.deepEqual(calls, [
    ["list", { ownerRefType: "wiki_entry", ownerRefId: "entry_1", limit: 200 }],
    ["record", {
      relationId: "relation_1",
      ownerRefType: "wiki_entry",
      ownerRefId: "entry_1",
      decision: "confirm",
      actor: "admin"
    }]
  ]);
});

test("api exposes full relation evidence only to administrators", async () => {
  const testbed = createApiRouteTestbed({
    authService: { requireAuth: async () => ({ username: "admin" }) },
    contentRelationService: {
      getEntityRelations: async (options) => ({ ok: true, options, outgoing: [], incoming: [] })
    }
  });

  const { payload } = await testbed.handle(
    "/api/content-relations/entity?refType=wiki_entry&refId=entry_1"
  );

  assert.equal(payload.options.includeEvidenceDetails, true);
});

test("api exposes reports matched by an exact relation concept", async () => {
  const testbed = createApiRouteTestbed({
    contentRelationService: {
      findReportEntriesByConcept: async (options) => ({
        ok: true,
        options,
        entryIds: ["report_1"]
      })
    }
  });

  const { payload } = await testbed.handle(
    "/api/content-relations/report-matches?nodeType=technology&key=world%20model&limit=20"
  );

  assert.deepEqual(payload.entryIds, ["report_1"]);
  assert.deepEqual(payload.options, {
    nodeType: "technology",
    key: "world model",
    label: null,
    limit: "20"
  });
});

test("relation metrics are visible only to administrators", async () => {
  const admin = createApiRouteTestbed({
    authService: { requireAuth: async () => ({ username: "admin" }) },
    contentRelationService: {
      getQueryMetrics: () => ({
        operations: { entity: { latencyMs: { samples: 3, p95: 12 } } }
      })
    }
  });
  const ordinary = createApiRouteTestbed({
    contentRelationService: { getQueryMetrics: () => ({ operations: {} }) }
  });

  const allowed = await admin.handle("/api/content-relations/metrics");
  const denied = await ordinary.handle("/api/content-relations/metrics");

  assert.equal(allowed.payload.metrics.operations.entity.latencyMs.p95, 12);
  assert.equal(denied.res.statusCode, 403);
  assert.equal(canReadRelationMetrics({ role: "system" }, () => false), true);
});

test("relation quality snapshot is visible only to administrators", async () => {
  const admin = createApiRouteTestbed({
    authService: { requireAuth: async () => ({ username: "admin" }) },
    contentRelationService: {
      getQualitySnapshot: async () => ({ ok: true, metrics: { activeAssertions: 12 }, issues: {} })
    }
  });
  const ordinary = createApiRouteTestbed({
    contentRelationService: {
      getQualitySnapshot: async () => {
        throw new Error("must not inspect");
      }
    }
  });

  const allowed = await admin.handle("/api/content-relations/quality");
  const denied = await ordinary.handle("/api/content-relations/quality");

  assert.equal(allowed.payload.metrics.activeAssertions, 12);
  assert.equal(denied.res.statusCode, 403);
});

test("content connection canary preview is visible only to administrators", async () => {
  const calls = [];
  const admin = createApiRouteTestbed({
    authService: { requireAuth: async () => ({ username: "admin" }) },
    contentRelationService: {
      previewConnectionCanary: async (options) => {
        calls.push(options);
        return { ok: true, dryRun: true, entries: [], metrics: { selectedEntries: 0 } };
      }
    }
  });
  const ordinary = createApiRouteTestbed({
    contentRelationService: {
      previewConnectionCanary: async () => {
        throw new Error("must not preview");
      }
    }
  });

  const allowed = await admin.handle(
    "/api/content-relations/canary?limit=3&recentDays=14&scope=paper"
  );
  const denied = await ordinary.handle("/api/content-relations/canary");

  assert.equal(allowed.payload.dryRun, true);
  assert.deepEqual(calls, [{ limit: "3", recentDays: "14", scope: "paper" }]);
  assert.equal(denied.res.statusCode, 403);
});

test("api rebuilds authoritative content relations for an entry", async () => {
  const testbed = createApiRouteTestbed({
    authService: { requireAuth: async () => ({ username: "admin" }) },
    readBodyJson: async () => ({ entryId: "entry_1" }),
    contentRelationService: {
      projectEntry: async (entryId, options) => ({ ok: true, entryId, actor: options.actor })
    }
  });

  const { payload, res } = await testbed.handle("/api/content-relations/rebuild", { method: "POST" });

  assert.equal(res.statusCode, 200);
  assert.equal(payload.ok, true);
  assert.equal(payload.entryId, "entry_1");
  assert.equal(payload.actor, "admin");
});

test("api queues a targeted content connection rebuild", async () => {
  const calls = [];
  const testbed = createApiRouteTestbed({
    authService: { requireAuth: async () => ({ username: "admin" }) },
    readBodyJson: async () => ({
      entryId: "entry_1",
      mode: "connections"
    }),
    contentRelationService: {
      enqueueEntryConnections: async (entryId, options) => {
        calls.push({ entryId, options });
        return { ok: true, task: { id: "task_connection_1" } };
      }
    }
  });

  const { payload, res } = await testbed.handle(
    "/api/content-relations/rebuild",
    { method: "POST" }
  );

  assert.equal(res.statusCode, 200);
  assert.equal(payload.task.id, "task_connection_1");
  assert.deepEqual(calls, [{
    entryId: "entry_1",
    options: { actor: "admin", force: true }
  }]);
});

test("api rejects unsupported content relation rebuild modes", async () => {
  const testbed = createApiRouteTestbed({
    authService: { requireAuth: async () => ({ username: "admin" }) },
    readBodyJson: async () => ({ entryId: "entry_1", mode: "everything" }),
    contentRelationService: {
      projectEntry: async () => {
        throw new Error("must not rebuild");
      }
    }
  });

  const { payload, res } = await testbed.handle(
    "/api/content-relations/rebuild",
    { method: "POST" }
  );

  assert.equal(res.statusCode, 400);
  assert.equal(payload.error, "不支持的关系重建模式");
});

test("relation rebuild requires administrator permission", async () => {
  const testbed = createApiRouteTestbed({
    readBodyJson: async () => ({ entryId: "entry_1" }),
    contentRelationService: {
      projectEntry: async () => {
        throw new Error("must not rebuild");
      }
    }
  });

  const { res } = await testbed.handle("/api/content-relations/rebuild", { method: "POST" });

  assert.equal(res.statusCode, 403);
});

test("source evidence status changes require admin and dispatch explicit actions", async () => {
  const calls = [];
  const admin = createApiRouteTestbed({
    authService: { requireAuth: async () => ({ username: "admin" }) },
    readBodyJson: async () => ({ sourceId: "source_1", action: "invalidate" }),
    contentRelationService: {
      invalidateSource: async (sourceId) => {
        calls.push(sourceId);
        return { ok: true, sourceId, status: "invalid" };
      }
    }
  });
  const ordinary = createApiRouteTestbed({
    readBodyJson: async () => ({ sourceId: "source_1", action: "invalidate" }),
    contentRelationService: {
      invalidateSource: async () => {
        throw new Error("must not invalidate");
      }
    }
  });

  const allowed = await admin.handle("/api/content-relations/sources/status", { method: "POST" });
  const denied = await ordinary.handle("/api/content-relations/sources/status", { method: "POST" });

  assert.equal(allowed.payload.status, "invalid");
  assert.deepEqual(calls, ["source_1"]);
  assert.equal(denied.res.statusCode, 403);
});

test("entry version restore leaves relation refresh to domain event subscribers", async () => {
  const routes = createEntryVersionRoutes({
    json,
    logApi: () => {},
    isAdminUser: (user) => user.username === "admin",
    readBodyJson: async () => ({ versionId: "version_1" }),
    entryVersionApiService: {
      restoreEntryVersion: async () => ({ ok: true, entryId: "entry_1" })
    }
  });
  const res = createMockResponse();

  await routes.handle(
    { method: "POST" },
    res,
    new URL("http://localhost/api/entries/versions/restore"),
    { currentUser: { username: "admin" } }
  );
  assert.equal(parseJsonBody(res).entryId, "entry_1");
});

test("entry source removal leaves relation refresh to the workflow domain event", async () => {
  const testbed = createApiRouteTestbed({
    authService: { requireAuth: async () => ({ username: "admin", role: "admin" }) },
    readBodyJson: async () => ({ entryId: "entry_1", sourceId: "source_1", actor: "编辑人" }),
    entryWorkflowService: {
      removeEntrySourceRef: async () => ({ ok: true, entryId: "entry_1" })
    }
  });

  const { payload } = await testbed.handle("/api/entries/source-ref/remove", { method: "POST" });

  assert.equal(payload.entryId, "entry_1");
  assert.equal(payload.contentRelations, undefined);
});

test("entry deletion leaves relation retraction to the workflow domain event", async () => {
  const testbed = createApiRouteTestbed({
    authService: { requireAuth: async () => ({ username: "admin", role: "admin" }) },
    readBodyJson: async () => ({ entryId: "entry_1" }),
    entryWorkflowService: {
      deleteEntry: async () => ({ ok: true, deletedEntryId: "entry_1" })
    }
  });

  const { payload } = await testbed.handle("/api/entries/delete", { method: "POST" });

  assert.equal(payload.deletedEntryId, "entry_1");
  assert.equal(payload.contentRelations, undefined);
});

test("api lists and reviews relation candidates", async () => {
  const reviews = [];
  const testbed = createApiRouteTestbed({
    authService: { requireAuth: async () => ({ username: "admin" }) },
    readBodyJson: async () => ({ candidateId: "candidate_1", action: "confirm" }),
    contentRelationService: {
      listCandidates: async (options) => ({ ok: true, candidates: [{ id: "candidate_1" }], options }),
      reviewCandidate: async (candidateId, action, options) => {
        reviews.push({ candidateId, action, actor: options.actor });
        return { ok: true, candidate: { id: candidateId, status: "confirmed" } };
      }
    }
  });

  const listed = await testbed.handle(
    "/api/content-relations/candidates?ownerId=report_1&projectorKey=content_connection_planner_v1"
  );
  const reviewed = await testbed.handle("/api/content-relations/candidates/review", { method: "POST" });

  assert.equal(listed.payload.candidates[0].id, "candidate_1");
  assert.equal(reviewed.payload.candidate.status, "confirmed");
  assert.equal(listed.payload.options.projectorKey, "content_connection_planner_v1");
  assert.deepEqual(reviews, [{ candidateId: "candidate_1", action: "confirm", actor: "admin" }]);
});

test("candidate review endpoints require administrator permission", async () => {
  const testbed = createApiRouteTestbed({
    contentRelationService: {
      listCandidates: async () => ({ ok: true, candidates: [] })
    }
  });

  const { res } = await testbed.handle("/api/content-relations/candidates");

  assert.equal(res.statusCode, 403);
});
