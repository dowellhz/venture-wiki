"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createEntityWatchRoutes } = require("../routes/entity-watch-routes.js");

test("entity watch routes scope subscriptions and feed to the current user", async () => {
  let response = null;
  let subscribed = null;
  const routes = createEntityWatchRoutes({
    json: async (_res, payload) => { response = payload; },
    readBodyJson: async () => ({ refType: "wiki_entry", refId: "entry_1" }),
    entityWatchService: {
      subscribe: async (payload) => {
        subscribed = payload;
        return { ok: true };
      },
      readFeed: async (actor) => ({ ok: true, actor, items: [] })
    }
  });

  await routes.handle(
    { method: "POST" },
    {},
    new URL("http://localhost/api/entity-watches/subscribe"),
    { currentUser: { username: "alice" } }
  );
  assert.equal(subscribed.actor, "alice");

  await routes.handle(
    { method: "GET" },
    {},
    new URL("http://localhost/api/entity-watches/feed"),
    { currentUser: { username: "alice" } }
  );
  assert.equal(response.actor, "alice");
});
