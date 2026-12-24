"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createReviewInboxRoutes } = require("../routes/review-inbox-routes.js");
const { createMockResponse, parseJsonBody } = require("./helpers/http.js");
const { json } = require("../shared/http-utils.js");

test("review inbox route requires an administrator", async () => {
  const routes = createReviewInboxRoutes({
    json,
    reviewInboxService: { query: async () => ({ ok: true, items: [] }) },
    isAdminUser: () => false
  });
  const res = createMockResponse();

  const handled = await routes.handle(
    { method: "GET" },
    res,
    new URL("http://localhost/api/review-inbox"),
    { currentUser: { username: "reader" } }
  );

  assert.equal(handled, true);
  assert.equal(res.statusCode, 403);
  assert.equal(parseJsonBody(res).ok, false);
});

test("review inbox route forwards filters to the query service", async () => {
  let received = null;
  const routes = createReviewInboxRoutes({
    json,
    reviewInboxService: {
      query: async (options) => {
        received = options;
        return { ok: true, items: [{ id: "draft:draft_1" }] };
      }
    },
    isAdminUser: () => true
  });
  const res = createMockResponse();

  await routes.handle(
    { method: "GET" },
    res,
    new URL("http://localhost/api/review-inbox?kind=draft&severity=high&query=alpha&limit=10&offset=2"),
    { currentUser: { username: "admin" } }
  );

  assert.deepEqual(received, {
    kinds: "draft",
    severity: "high",
    query: "alpha",
    limit: "10",
    offset: "2"
  });
  assert.equal(parseJsonBody(res).items[0].id, "draft:draft_1");
});
