const test = require("node:test");
const assert = require("node:assert/strict");

const userDraftApi = require("../frontend/app-user-management-draft.js");

test("app user management draft captures and restores only on user view", () => {
  const usernameInput = { value: "alice" };
  const passwordInput = { value: "secret" };
  let draft = { newUsername: "", newPassword: "" };
  const controller = userDraftApi.create({
    query: (selector) => ({
      "#authNewUsernameInput": usernameInput,
      "#authNewCredentialInput": passwordInput
    })[selector] || null,
    getCurrentView: () => "user",
    authViewModel: {
      getUserManagementDraft: () => draft,
      setUserManagementDraft: (next) => { draft = next; }
    }
  });

  controller.captureUserManagementDraft();
  assert.deepEqual(draft, { newUsername: "alice", newPassword: "secret" });

  usernameInput.value = "";
  passwordInput.value = "";
  controller.restoreUserManagementDraft();
  assert.equal(usernameInput.value, "alice");
  assert.equal(passwordInput.value, "secret");
});

test("app user management draft ignores non-user views", () => {
  let draft = { newUsername: "", newPassword: "" };
  const controller = userDraftApi.create({
    query: () => ({ value: "ignored" }),
    getCurrentView: () => "admin",
    authViewModel: {
      getUserManagementDraft: () => draft,
      setUserManagementDraft: (next) => { draft = next; }
    }
  });

  controller.captureUserManagementDraft();
  assert.deepEqual(draft, { newUsername: "", newPassword: "" });
});
