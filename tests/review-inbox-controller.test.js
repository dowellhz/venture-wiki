"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { create } = require("../frontend/review-inbox-controller.js");

test("review inbox controller hydrates once and renders server items", async () => {
  const container = { hidden: true, innerHTML: "" };
  const feedContainer = { hidden: true, innerHTML: "" };
  let requests = 0;
  const controller = create({
    query: (selector) => selector === "#watchFeedPanel" ? feedContainer : container,
    apiClient: {
      requestJson: async (url) => {
        requests += 1;
        return url.includes("/feed")
          ? { ok: true, unread: 0, items: [] }
          : { ok: true, summary: { total: 1 }, items: [{ id: "draft:1" }] };
      }
    },
    isCurrentUserAdmin: () => true,
    view: {
      render: (state) => `${state.status}:${state.payload?.items?.length || 0}`,
      renderWatchFeed: (state) => `feed:${state.status}`
    }
  });

  await controller.hydrate();
  await controller.hydrate();

  assert.equal(requests, 2);
  assert.equal(container.hidden, false);
  assert.equal(container.innerHTML, "ready:1");
});

test("review inbox controller hides the panel from non-admin users", async () => {
  const container = { hidden: false, innerHTML: "old" };
  const feedContainer = { hidden: true, innerHTML: "" };
  const controller = create({
    query: (selector) => selector === "#watchFeedPanel" ? feedContainer : container,
    apiClient: { requestJson: async () => ({ ok: true }) },
    isCurrentUserAdmin: () => false,
    view: { render: () => "visible", renderWatchFeed: () => "feed" }
  });

  controller.render();
  const result = await controller.hydrate();

  assert.equal(container.hidden, true);
  assert.equal(result, null);
  assert.equal(feedContainer.hidden, false);
});

test("review inbox controller removes a resolved person review immediately", async () => {
  const container = { hidden: true, innerHTML: "" };
  const feedContainer = { hidden: true, innerHTML: "" };
  const controller = create({
    query: (selector) => selector === "#watchFeedPanel" ? feedContainer : container,
    apiClient: {
      requestJson: async (url) => url.includes("/feed")
        ? { ok: true, unread: 0, items: [] }
        : {
            ok: true,
            summary: { total: 2, byKind: { draft: 1, person_duplicate: 1 }, bySeverity: { medium: 2 } },
            items: [
              { id: "draft:1", kind: "draft", severity: "medium", target: { refId: "draft_1" } },
              { id: "person:1", kind: "person_duplicate", severity: "medium", target: { refId: "person_a::person_b" } }
            ]
          }
    },
    isCurrentUserAdmin: () => true,
    view: { render: (state) => JSON.stringify(state.payload), renderWatchFeed: () => "" }
  });

  await controller.hydrate();
  controller.removeResolvedItem({ kind: "person_duplicate", refId: "person_a::person_b" });

  const payload = JSON.parse(container.innerHTML);
  assert.deepEqual(payload.items.map((item) => item.id), ["draft:1"]);
  assert.equal(payload.summary.total, 1);
  assert.deepEqual(payload.summary.byKind, { draft: 1 });
  assert.deepEqual(payload.summary.bySeverity, { medium: 1 });
});

test("review inbox controller does not restore a resolved review from an older in-flight response", async () => {
  const container = { hidden: true, innerHTML: "" };
  const feedContainer = { hidden: true, innerHTML: "" };
  let resolveReviewRequest;
  const controller = create({
    query: (selector) => selector === "#watchFeedPanel" ? feedContainer : container,
    apiClient: {
      requestJson: async (url) => url.includes("/feed")
        ? { ok: true, unread: 0, items: [] }
        : new Promise((resolve) => { resolveReviewRequest = resolve; })
    },
    isCurrentUserAdmin: () => true,
    view: { render: (state) => JSON.stringify(state.payload), renderWatchFeed: () => "" }
  });

  const hydration = controller.hydrate();
  controller.removeResolvedItem({ kind: "person_duplicate", refId: "person_a::person_b" });
  resolveReviewRequest({
    ok: true,
    summary: { total: 1, byKind: { person_duplicate: 1 }, bySeverity: { medium: 1 } },
    items: [{ id: "person:1", kind: "person_duplicate", severity: "medium", target: { refId: "person_a::person_b" } }]
  });
  await hydration;

  const payload = JSON.parse(container.innerHTML);
  assert.deepEqual(payload.items, []);
  assert.equal(payload.summary.total, 0);
});
