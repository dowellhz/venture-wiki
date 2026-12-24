"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createCompanySimilarityRoutes
} = require("../routes/company-similarity-routes.js");
const { createApiRouteTestbed } = require("./helpers/api-route.js");

test("api exposes similar companies separately from content relations", async () => {
  const testbed = createApiRouteTestbed({
    companySimilarityService: {
      findSimilarCompanies: async (entryId, options) => ({
        ok: true,
        entryId,
        limit: options.limit,
        dynamic: true,
        items: [{ company: { id: "company_2" }, scorePercent: 86 }]
      })
    }
  });

  const { payload, res } = await testbed.handle(
    "/api/company-similarity?entryId=company_1&limit=5"
  );

  assert.equal(res.statusCode, 200);
  assert.equal(payload.entryId, "company_1");
  assert.equal(payload.dynamic, true);
  assert.equal(payload.items[0].scorePercent, 86);
});

test("company similarity route selects the corpus by canonical ref type", async () => {
  const calls = [];
  let response = null;
  const routes = createCompanySimilarityRoutes({
    json: async (_res, payload) => { response = payload; },
    companySimilarityService: {
      findSimilarCompanies: async (id) => {
        calls.push(`wiki:${id}`);
        return { ok: true, refType: "wiki_entry" };
      }
    },
    usCompanySimilarityService: {
      findSimilarCompanies: async (id) => {
        calls.push(`us:${id}`);
        return { ok: true, refType: "us_company" };
      }
    }
  });

  const handled = await routes.handle(
    { method: "GET" },
    {},
    new URL("http://localhost/api/company-similarity?entryId=us_1&refType=us_company")
  );

  assert.equal(handled, true);
  assert.deepEqual(calls, ["us:us_1"]);
  assert.equal(response.refType, "us_company");
});

test("company similarity feedback route requires admin and forwards the decision", async () => {
  let response = null;
  let status = 200;
  let recorded = null;
  const routes = createCompanySimilarityRoutes({
    json: async (_res, payload, nextStatus = 200) => {
      response = payload;
      status = nextStatus;
    },
    readBodyJson: async () => ({
      entryId: "company_1",
      candidateId: "company_2",
      refType: "wiki_entry",
      decision: "same_lane"
    }),
    isAdminUser: (user) => user?.role === "admin",
    companySimilarityService: {
      recordFeedback: async (payload) => {
        recorded = payload;
        return { ok: true };
      }
    }
  });

  await routes.handle(
    { method: "POST" },
    {},
    new URL("http://localhost/api/company-similarity/feedback"),
    { currentUser: { role: "member" } }
  );
  assert.equal(status, 403);

  await routes.handle(
    { method: "POST" },
    {},
    new URL("http://localhost/api/company-similarity/feedback"),
    { currentUser: { role: "admin", username: "reviewer" } }
  );
  assert.equal(response.ok, true);
  assert.equal(recorded.actor, "reviewer");
  assert.equal(recorded.decision, "same_lane");
});
