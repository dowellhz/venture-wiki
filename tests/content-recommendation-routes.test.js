"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createContentRecommendationRoutes
} = require("../routes/content-recommendation-routes.js");

test("content recommendation route reads only a supported materialized recommendation type", async () => {
  let payload = null;
  let received = null;
  const routes = createContentRecommendationRoutes({
    json: async (_res, value) => { payload = value; },
    recommendationService: {
      read: async (options) => {
        received = options;
        return { ok: true, recommendation: true, items: [] };
      }
    }
  });

  const handled = await routes.handle(
    { method: "GET" },
    {},
    new URL("http://localhost/api/content-relations/recommendations?type=report_further_reading&refId=report_1&limit=5")
  );

  assert.equal(handled, true);
  assert.equal(payload.recommendation, true);
  assert.deepEqual(received, {
    recommendationType: "report_further_reading",
    subjectRefType: "wiki_entry",
    subjectRefId: "report_1",
    limit: "5"
  });
});

test("content recommendation rebuild fails closed when its contract service is unavailable", async () => {
  let payload = null;
  let status = null;
  const routes = createContentRecommendationRoutes({
    json: async (_res, value, code) => { payload = value; status = code; },
    readBodyJson: async () => ({
      recommendationType: "report_further_reading",
      subjectRefId: "report_1"
    }),
    isAdminUser: () => true
  });

  const handled = await routes.handle(
    { method: "POST" },
    {},
    new URL("http://localhost/api/content-relations/recommendations/rebuild"),
    { currentUser: { username: "admin" } }
  );

  assert.equal(handled, true);
  assert.equal(status, 503);
  assert.deepEqual(payload, { ok: false, error: "内容推荐服务未启用" });
});
