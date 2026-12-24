const assert = require("node:assert/strict");
const test = require("node:test");
const { createApiRouter } = require("../routes/api-router.js");
const { createMockResponse } = require("./helpers/http.js");
const { createApiRouteTestbed } = require("./helpers/api-route.js");

test("person duplicate inbox target exists in the initial review workspace state", async () => {
  const workerState = {
    summary: { queuedForReview: 1 },
    reviewQueue: [{
      left: { id: "person_left", title: "张刘" },
      right: { id: "person_right", title: "张刘" },
      decision: { confidence: 0.5, recommendedAction: "review" }
    }]
  };
  const admin = { username: "admin", role: "admin" };
  const testbed = createApiRouteTestbed({
    authService: {
      currentUser: async () => admin,
      requireAuth: async () => admin
    },
    readClientStateCore: async () => ({ entries: [], drafts: [], sources: [], pipeline: [] }),
    postgresWikiStore: {
      readAppStateValue: async (key) => key === "personDuplicateJudgeWorker" ? workerState : {}
    }
  });

  const bootstrap = await testbed.handle("/api/auth/bootstrap?scope=initial");
  const inbox = await testbed.handle("/api/review-inbox");

  assert.equal(inbox.payload.items[0].target.refId, "person_left::person_right");
  assert.equal(bootstrap.payload.state.personDuplicateReviewQueue[0].id, inbox.payload.items[0].target.refId);
});

test("api router exposes person duplicate review queue in client state", async () => {
  const router = createApiRouter({
    logApi: () => {},
    json: (res, payload, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
    },
    authService: { requireAuth: async () => ({ username: "tester" }) },
    readClientStateCore: async () => ({ entries: [{ id: "entry_1" }], drafts: [] }),
    postgresWikiStore: {
      readAppStateValue: async (key) => key === "personDuplicateJudgeWorker" ? {
        summary: { queuedForReview: 1 },
        reviewQueue: [{
          left: { id: "person_a", title: "都大龙" },
          right: { id: "person_b", title: "都大龙" },
          decision: { confidence: 0.82, recommendedAction: "review" }
        }]
      } : {}
    }
  });
  const res = createMockResponse();

  await router.handle({ method: "GET", headers: {} }, res, new URL("http://localhost/api/state/core"));

  const payload = JSON.parse(res.body);
  assert.equal(payload.state.personDuplicateReviewQueue.length, 1);
  assert.equal(payload.state.personDuplicateReviewQueue[0].id, "person_a::person_b");
  assert.deepEqual(payload.state.personDuplicateReviewSummary, { queuedForReview: 1 });
});

test("api router resolves keep-separate person duplicate review", async () => {
  let appState = {
    personDuplicateJudgeWorker: {
      summary: { queuedForReview: 1 },
      reviewQueue: [{
        left: { id: "person_a", title: "都大龙" },
        right: { id: "person_b", title: "都大龙" },
        decision: { confidence: 0.82, recommendedAction: "review" }
      }],
      resolvedReviews: []
    }
  };
  const router = createApiRouter({
    readBodyJson: async () => ({ reviewId: "person_a::person_b" }),
    logApi: () => {},
    json: (res, payload, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
    },
    authService: { requireAuth: async () => ({ username: "tester" }) },
    readClientState: async () => ({ entries: [], drafts: [] }),
    appendAuditEvent: async () => {},
    postgresWikiStore: {
      readAppStateValue: async (key, fallback) => appState[key] ?? fallback,
      writeAppStateValue: async (key, value) => {
        appState[key] = JSON.parse(JSON.stringify(value));
        return { ok: true };
      }
    }
  });
  const res = createMockResponse();

  await router.handle({ method: "POST", headers: {} }, res, new URL("http://localhost/api/person-duplicate-reviews/keep-separate"));

  const payload = JSON.parse(res.body);
  assert.equal(payload.ok, true);
  assert.equal(payload.action, "keep_separate");
  assert.deepEqual(appState.personDuplicateJudgeWorker.reviewQueue, []);
  assert.equal(appState.personDuplicateJudgeWorker.resolvedReviews[0].action, "keep_separate");
  assert.equal(payload.state.personDuplicateReviewQueue.length, 0);
});

test("api router merges person duplicate review through merge service", async () => {
  let appState = {
    personDuplicateJudgeWorker: {
      summary: { queuedForReview: 1 },
      reviewQueue: [{
        left: { id: "person_a", title: "都大龙" },
        right: { id: "person_b", title: "都大龙" },
        decision: {
          samePerson: true,
          confidence: 0.93,
          recommendedAction: "merge",
          survivorId: "person_a"
        }
      }],
      resolvedReviews: []
    }
  };
  const persistedState = {
    entries: [
      {
        id: "person_a",
        type: "人物",
        title: "都大龙",
        summary: "都大龙现任章鱼动力 创始人兼CEO。",
        updatedAt: "2026-06-29T00:00:00.000Z",
        sections: { 当前身份: "章鱼动力 创始人兼CEO", 人物简介: "都大龙现任章鱼动力 创始人兼CEO。" },
        personProfile: {
          currentTitle: "创始人兼CEO",
          currentCompanies: ["章鱼动力"],
          companyRelations: [{ companyEntryId: "company_a", companyName: "章鱼动力", role: "创始人兼CEO", relationType: "current_role" }],
          profileText: "都大龙现任章鱼动力 创始人兼CEO。",
          dataStatus: "enriched"
        },
        personFacts: [],
        evidence: []
      },
      {
        id: "person_b",
        type: "人物",
        title: "都大龙",
        summary: "都大龙现任鉴智机器人 联合创始人、CTO。",
        updatedAt: "2026-06-29T00:00:00.000Z",
        sections: { 当前身份: "鉴智机器人 联合创始人、CTO", 人物简介: "都大龙现任鉴智机器人 联合创始人、CTO。" },
        personProfile: {
          currentTitle: "联合创始人、CTO",
          currentCompanies: ["鉴智机器人"],
          companyRelations: [{ companyEntryId: "company_b", companyName: "鉴智机器人", role: "联合创始人、CTO", relationType: "current_role" }],
          profileText: "都大龙现任鉴智机器人 联合创始人、CTO。",
          dataStatus: "enriched"
        },
        personFacts: [],
        evidence: []
      }
    ]
  };
  const router = createApiRouter({
    readBodyJson: async () => ({ reviewId: "person_a::person_b" }),
    logApi: () => {},
    json: (res, payload, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
    },
    authService: { requireAuth: async () => ({ username: "tester" }) },
    readClientState: async () => ({
      entries: persistedState.entries.map((entry) => ({ id: entry.id, title: entry.title, type: entry.type })),
      drafts: []
    }),
    appendAuditEvent: async () => {},
    postgresWikiStore: {
      readClientState: async () => ({
        entries: persistedState.entries.map((entry) => ({ id: entry.id, title: entry.title, type: entry.type })),
        drafts: []
      }),
      readEntryById: async (entryId) => {
        const entry = persistedState.entries.find((item) => item.id === entryId);
        return entry ? JSON.parse(JSON.stringify(entry)) : null;
      },
      readAppStateValue: async (key, fallback) => appState[key] ?? fallback,
      writeAppStateValue: async (key, value) => {
        appState[key] = JSON.parse(JSON.stringify(value));
        return { ok: true };
      },
      commitPersonIdentityMerge: async ({ survivor, duplicate, changedCompanies }) => {
        persistedState.entries = persistedState.entries
          .filter((entry) => entry.id !== duplicate.id)
          .map((entry) => {
            if (entry.id === survivor.id) return JSON.parse(JSON.stringify(survivor));
            return JSON.parse(JSON.stringify(changedCompanies.find((company) => company.id === entry.id) || entry));
          });
        return { ok: true, survivorId: survivor.id };
      }
    }
  });
  const res = createMockResponse();

  await router.handle({ method: "POST", headers: {} }, res, new URL("http://localhost/api/person-duplicate-reviews/merge"));

  const payload = JSON.parse(res.body);
  assert.equal(payload.ok, true);
  assert.equal(payload.action, "merge");
  assert.equal(persistedState.entries.length, 1);
  assert.deepEqual(appState.personDuplicateJudgeWorker.reviewQueue, []);
  assert.equal(appState.personDuplicateJudgeWorker.resolvedReviews[0].action, "merge");
  assert.equal(payload.state.personDuplicateReviewQueue.length, 0);
});
