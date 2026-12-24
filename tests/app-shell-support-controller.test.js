const test = require("node:test");
const assert = require("node:assert/strict");

const supportApi = require("../frontend/app-shell-support-controller.js");

function createController(overrides = {}) {
  const calls = [];
  const restrictedButtons = ["admin", "radar", "status", "us-radar"].map((view) => ({
    view,
    hidden: true,
    attrs: { "aria-hidden": "true" },
    setAttribute(name, value) {
      this.attrs[name] = value;
    }
  }));
  const adminButton = restrictedButtons[0];
  const panel = { removed: false, remove() { this.removed = true; } };
  const controller = supportApi.create({
    query: (selector) => selector === "#updateLog" ? { closest: () => panel } : null,
    queryAll: (selector) => selector.includes('[data-view="admin"]') ? restrictedButtons : [],
    apiBase: "http://127.0.0.1:1234",
    getCurrentView: () => "wiki",
    authViewModel: {
      getAuthState: () => ({ loading: false, users: [] }),
      getAuthUsersHydrating: () => false
    },
    isCurrentUserAdmin: () => true,
    hydrateAuthUsers: async () => calls.push(["hydrateAuthUsers"]),
    renderAdmin: () => calls.push(["renderAdmin"]),
    ...overrides
  });
  return { controller, calls, adminButton, restrictedButtons, panel };
}

test("app shell support restricts admin-only views and navigation visibility", () => {
  const { controller, restrictedButtons, calls } = createController({
    isCurrentUserAdmin: () => false
  });

  for (const view of ["admin", "radar", "status", "us-radar"]) {
    assert.equal(controller.canAccessView(view), false, `${view} should require an admin`);
  }
  assert.equal(controller.canAccessView("wiki"), true);
  assert.equal(controller.canAccessView("us"), true);
  controller.renderNavigationPermissions();
  for (const button of restrictedButtons) {
    assert.equal(button.hidden, true, `${button.view} should be hidden`);
    assert.equal(button.attrs["aria-hidden"], "true");
  }
  assert.deepEqual(calls, []);
});

test("app shell support shows admin-only navigation to administrators", () => {
  const { controller, restrictedButtons, calls } = createController();

  controller.renderNavigationPermissions();

  for (const button of restrictedButtons) {
    assert.equal(button.hidden, false, `${button.view} should be visible`);
    assert.equal(button.attrs["aria-hidden"], "false");
  }
  assert.deepEqual(calls, []);
});

test("app shell support cleans review update panel", () => {
  const { controller, panel } = createController();

  controller.cleanupReviewUpdateLogPanel();

  assert.equal(panel.removed, true);
});

test("app shell support hydrates auth users on user view", async () => {
  const { controller, calls } = createController({
    getCurrentView: () => "user"
  });

  controller.ensureAuthUsersForCurrentView();
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(calls, [["hydrateAuthUsers"], ["renderAdmin"]]);
});
