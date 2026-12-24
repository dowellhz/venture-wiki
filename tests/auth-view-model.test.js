const assert = require("node:assert/strict");
const test = require("node:test");
const { create } = require("../frontend/auth-view-model.js");

test("auth view model owns auth state and admin identity", () => {
  const vm = create();
  assert.deepEqual(vm.getAuthState(), {
    loading: true,
    authenticated: false,
    user: null,
    users: [],
    message: ""
  });

  vm.setAuthState({ loading: false, authenticated: true, user: { username: "admin" }, users: [{ username: "alice" }] });
  assert.equal(vm.getCurrentUsername(), "admin");
  assert.equal(vm.isCurrentUserAdmin(), true);
  assert.deepEqual(vm.updateAuthState({ message: "ok" }).users, [{ username: "alice" }]);
  assert.equal(vm.getAuthState().message, "ok");
});

test("auth view model owns auth pending flags and user draft", () => {
  const vm = create();

  assert.equal(vm.setAuthUsersHydrating(true), true);
  assert.equal(vm.getAuthUsersHydrating(), true);
  assert.equal(vm.setAuthUserActionPending(true), true);
  assert.equal(vm.getAuthUserActionPending(), true);
  assert.equal(vm.setAuthLogoutPending(true), true);
  assert.equal(vm.getAuthLogoutPending(), true);

  assert.deepEqual(vm.setUserManagementDraft({ newUsername: "alice", newPassword: "secret" }), {
    newUsername: "alice",
    newPassword: "secret"
  });
  assert.deepEqual(vm.getUserManagementDraft(), { newUsername: "alice", newPassword: "secret" });
});
