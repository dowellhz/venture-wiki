(function initWikiAppUserManagementDraft(global) {
  function create(deps = {}) {
    const {
      query = () => null,
      getCurrentView = () => "",
      authViewModel
    } = deps;

    function captureUserManagementDraft() {
      if (getCurrentView() !== "user") return;
      const usernameInput = query("#authNewUsernameInput");
      const passwordInput = query("#authNewCredentialInput");
      if (!usernameInput && !passwordInput) return;
      const draft = authViewModel.getUserManagementDraft();
      authViewModel.setUserManagementDraft({
        newUsername: usernameInput?.value || draft.newUsername || "",
        newPassword: passwordInput?.value || draft.newPassword || ""
      });
    }

    function restoreUserManagementDraft() {
      if (getCurrentView() !== "user") return;
      const usernameInput = query("#authNewUsernameInput");
      const passwordInput = query("#authNewCredentialInput");
      const draft = authViewModel.getUserManagementDraft();
      if (usernameInput && usernameInput.value !== draft.newUsername) usernameInput.value = draft.newUsername;
      if (passwordInput && passwordInput.value !== draft.newPassword) passwordInput.value = draft.newPassword;
    }

    return { captureUserManagementDraft, restoreUserManagementDraft };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiAppUserManagementDraft = api;
})(typeof window !== "undefined" ? window : globalThis);
