(function () {
  function create(deps) {
    const {
      $,
      apiClient,
      apiBase,
      authSessionHintKey,
      authCheckingMessage,
      authRequiredMessage,
      escapeHtml,
      cssEscape,
      getAuthState,
      setAuthState,
      getAuthUsersHydrating,
      setAuthUsersHydrating,
      getAuthUserActionPending,
      setAuthUserActionPending,
      getAuthLogoutPending,
      setAuthLogoutPending,
      getUserManagementDraft,
      setUserManagementDraft,
      setBackendHydrated,
      hydrateAuthBootstrap,
      applyServerCorePayload,
      hydrateServerState,
      hydrateLastBatchIngestStatus,
      startAuthenticatedServices,
      documentRef = typeof document !== "undefined" ? document : null,
      localStorageRef = typeof window !== "undefined" ? window.localStorage : null,
      render,
      renderAdmin,
      authView = window.WikiAuthView?.create?.({
        query: $,
        documentRef: document,
        escapeHtml,
        authCheckingMessage,
        authRequiredMessage
      })
    } = deps;
    const { hasAuthSessionHint, rememberAuthSession } = createAuthSessionStore(localStorageRef, authSessionHintKey, documentRef);

    function updateAuthState(patch) {
      setAuthState({ ...getAuthState(), ...patch });
    }

    function renderAuthScreen() {
      if (!apiBase) return;
      authView?.renderAuthScreen?.(getAuthState(), { hasAuthSessionHint: hasAuthSessionHint() });
    }

    async function loginSiteAdmin(event) {
      event.preventDefault();
      const username = $("#authUsernameInput")?.value.trim() || "";
      const password = $("#authPasswordInput")?.value || "";
      setAuthState({ ...getAuthState(), loading: true, message: "正在登录..." });
      renderAuthScreen();
      try {
        const result = await apiClient.postJson("/api/auth/login", { username, password });
        rememberAuthSession(true);
        setAuthState({ loading: false, authenticated: true, user: result.user || null, users: [], message: "" });
        startAuthenticatedServices?.();
        try {
          await hydrateAuthenticatedShell();
        } catch (error) {
          updateAuthState({ message: `登录后初始化失败：${error.message}` });
          render();
        }
      } catch (error) {
        rememberAuthSession(false);
        setAuthState({ loading: false, authenticated: false, user: null, users: [], message: `登录失败：${error.message}` });
        renderAuthScreen();
      }
    }

    async function hydrateAuthState() {
      if (!apiBase || !apiClient) return;
      setAuthState({ ...getAuthState(), loading: true, message: "" });
      renderAuthScreen();
      try {
        const result = await readAuthBootstrap();
        rememberAuthSession(Boolean(result.authenticated));
        setAuthState({
          ...getAuthState(),
          loading: false,
          authenticated: Boolean(result.authenticated),
          user: result.user || null,
          message: result.authenticated ? "" : authRequiredMessage
        });
        if (result.authenticated) {
          startAuthenticatedServices?.();
          const renderBeforeBootstrap = typeof hydrateAuthBootstrap !== "function";
          if (renderBeforeBootstrap) render();
          if (result.state || result.serverInfo) {
            await applyServerCorePayload?.(result);
          }
          else {
            if (!renderBeforeBootstrap) render();
            await hydrateServerState();
          }
          hydrateLastBatchIngestStatus?.().catch(() => {});
        } else {
          render();
        }
      } catch (error) {
        rememberAuthSession(false);
        setAuthState({ ...getAuthState(), loading: false, authenticated: false, user: null, message: `登录状态检查失败：${error.message}` });
        render();
      }
    }

    async function readAuthBootstrap() {
      if (typeof hydrateAuthBootstrap === "function") {
        try {
          const result = await hydrateAuthBootstrap();
          if (result && typeof result === "object") return result;
        } catch {}
      }
      return apiClient.requestJson("/api/auth/me");
    }

    async function hydrateAuthenticatedShell() {
      const bootstrap = await readAuthBootstrap();
      if (bootstrap?.state || bootstrap?.serverInfo) {
        await applyServerCorePayload?.(bootstrap);
      }
      else await hydrateServerState();
      hydrateLastBatchIngestStatus?.().catch(() => {});
    }

    async function hydrateAuthUsers() {
      const authState = getAuthState();
      if (!apiBase || !apiClient || !authState.authenticated) return;
      if (!isCurrentUserAdmin()) {
        updateAuthState({ users: [] });
        return;
      }
      if (getAuthUsersHydrating()) return;
      setAuthUsersHydrating(true);
      try {
        const result = await apiClient.requestJson("/api/auth/users");
        updateAuthState({ users: result.users || [] });
      } catch (error) {
        updateAuthState({ message: `读取用户失败：${error.message}` });
      } finally {
        setAuthUsersHydrating(false);
      }
    }

    function isCurrentUserAdmin() {
      return String(getAuthState().user?.username || "").trim().toLowerCase() === "admin";
    }

    async function createSiteUser() {
      if (getAuthUserActionPending()) return;
      const username = $("#authNewUsernameInput")?.value.trim() || "";
      const password = $("#authNewCredentialInput")?.value || "";
      setUserManagementDraft({ ...getUserManagementDraft(), newUsername: username, newPassword: password });
      setAuthUserActionPending(true);
      updateAuthState({ pendingUserAction: true, message: "正在新增用户..." });
      renderAdmin();
      try {
        const result = await apiClient.postJson("/api/auth/users", { username, password });
        updateAuthState({
          users: result.users || getAuthState().users,
          pendingUserAction: false,
          message: result.ok ? "用户已新增" : result.error || "新增失败"
        });
        if (result.ok) setUserManagementDraft({ newUsername: "", newPassword: "" });
      } catch (error) {
        updateAuthState({ pendingUserAction: false, message: `新增失败：${error.message}` });
      } finally {
        setAuthUserActionPending(false);
      }
      renderAdmin();
    }

    async function changeSiteUserPassword(username) {
      const input = $(`[data-auth-secret="${cssEscape(username)}"]`);
      const password = input?.value || "";
      try {
        const result = await apiClient.postJson("/api/auth/users/password", { username, password });
        updateAuthState({ users: result.users || getAuthState().users, message: result.ok ? "密码已修改" : result.error || "修改失败" });
      } catch (error) {
        updateAuthState({ message: `修改失败：${error.message}` });
      }
      renderAdmin();
    }

    async function deleteSiteUser(username) {
      if (!confirm(`确定删除用户「${username}」？`)) return;
      try {
        const result = await apiClient.postJson("/api/auth/users/delete", { username });
        updateAuthState({ users: result.users || getAuthState().users, message: result.ok ? "用户已删除" : result.error || "删除失败" });
      } catch (error) {
        updateAuthState({ message: `删除失败：${error.message}` });
      }
      renderAdmin();
    }

    async function logoutSiteAdmin() {
      if (getAuthLogoutPending()) return;
      setAuthLogoutPending(true);
      showLogoutOverlay();
      rememberAuthSession(false);
      setAuthState({ loading: false, authenticated: false, user: null, users: [], message: "已退出登录" });
      setBackendHydrated(false);
      requestAnimationFrame(() => {
        render();
        renderAuthScreen();
        removeLogoutOverlaySoon();
      });
      apiClient.postJson("/api/auth/logout", {}).catch(() => {}).finally(() => {
        setAuthLogoutPending(false);
      });
    }

    function showLogoutOverlay() {
      authView?.showLogoutOverlay?.();
    }

    function removeLogoutOverlaySoon() {
      setTimeout(() => authView?.removeLogoutOverlay?.(), 650);
    }

    return {
      renderAuthScreen,
      loginSiteAdmin,
      hydrateAuthState,
      hydrateAuthUsers,
      isCurrentUserAdmin,
      createSiteUser,
      changeSiteUserPassword,
      deleteSiteUser,
      logoutSiteAdmin,
      hasAuthSessionHint,
      rememberAuthSession
    };
  }

  function createAuthSessionStore(localStorageRef, authSessionHintKey, documentRef) {
    return {
      hasAuthSessionHint: () => {
        try {
          return localStorageRef?.getItem(authSessionHintKey) === "1";
        } catch {
          return false;
        }
      },
      rememberAuthSession: (authenticated) => {
        try {
          if (authenticated) localStorageRef?.setItem(authSessionHintKey, "1");
          else localStorageRef?.removeItem(authSessionHintKey);
        } catch {}
        documentRef?.documentElement?.classList?.toggle?.("auth-session-hinted", Boolean(authenticated));
      }
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") window.WikiAuthController = api;
})();
