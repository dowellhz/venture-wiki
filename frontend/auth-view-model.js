(function initWikiAuthViewModel(global) {
  function create() {
    let authState = emptyAuthState();
    let authUsersHydrating = false;
    let authUserActionPending = false;
    let authLogoutPending = false;
    let userManagementDraft = emptyUserManagementDraft();

    function emptyAuthState() {
      return { loading: true, authenticated: false, user: null, users: [], message: "" };
    }

    function emptyUserManagementDraft() {
      return { newUsername: "", newPassword: "" };
    }

    function getAuthState() {
      return authState;
    }

    function setAuthState(nextState = {}) {
      authState = {
        ...emptyAuthState(),
        ...(nextState && typeof nextState === "object" ? nextState : {})
      };
      return authState;
    }

    function updateAuthState(patch = {}) {
      return setAuthState({ ...authState, ...(patch && typeof patch === "object" ? patch : {}) });
    }

    function getCurrentUsername(fallback = "当前用户") {
      return authState.user?.username || fallback;
    }

    function isCurrentUserAdmin() {
      return String(authState.user?.username || "").trim().toLowerCase() === "admin";
    }

    function getAuthUsersHydrating() {
      return authUsersHydrating;
    }

    function setAuthUsersHydrating(value) {
      authUsersHydrating = Boolean(value);
      return authUsersHydrating;
    }

    function getAuthUserActionPending() {
      return authUserActionPending;
    }

    function setAuthUserActionPending(value) {
      authUserActionPending = Boolean(value);
      return authUserActionPending;
    }

    function getAuthLogoutPending() {
      return authLogoutPending;
    }

    function setAuthLogoutPending(value) {
      authLogoutPending = Boolean(value);
      return authLogoutPending;
    }

    function getUserManagementDraft() {
      return userManagementDraft;
    }

    function setUserManagementDraft(nextDraft = {}) {
      userManagementDraft = {
        ...emptyUserManagementDraft(),
        ...(nextDraft && typeof nextDraft === "object" ? nextDraft : {})
      };
      return userManagementDraft;
    }

    return {
      emptyAuthState,
      getAuthState,
      setAuthState,
      updateAuthState,
      getCurrentUsername,
      isCurrentUserAdmin,
      getAuthUsersHydrating,
      setAuthUsersHydrating,
      getAuthUserActionPending,
      setAuthUserActionPending,
      getAuthLogoutPending,
      setAuthLogoutPending,
      getUserManagementDraft,
      setUserManagementDraft
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof global !== "undefined") global.WikiAuthViewModel = api;
})(typeof window !== "undefined" ? window : globalThis);
