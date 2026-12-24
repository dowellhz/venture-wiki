(function initWikiAuthView(global) {
  function create(deps = {}) {
    const {
      query = () => null,
      documentRef = global.document,
      escapeHtml = (value) => String(value || ""),
      authCheckingMessage = "正在检查登录状态...",
      authRequiredMessage = "请先登录"
    } = deps;

    function renderAuthScreen(authState = {}, options = {}) {
      if (authState.loading && options.hasAuthSessionHint) {
        unlockAuth();
        removeAuthOverlay();
        return;
      }
      documentRef.body.classList.toggle("auth-locked", !authState.authenticated);
      if (authState.authenticated) {
        removeAuthOverlay();
        return;
      }
      const overlay = ensureOverlay("authOverlay");
      const message = authState.loading ? authCheckingMessage : (authState.message || authRequiredMessage);
      if (overlay.dataset.message === message) return;
      overlay.dataset.message = message;
      overlay.innerHTML = renderAuthOverlayHtml(authState, message);
    }

    function renderAuthOverlayHtml(authState = {}, message = "") {
      return `
        <section class="auth-card">
          <div>
            <h1>企业知识库</h1>
            <p>${escapeHtml(authState.loading ? message : "请输入账号和密码登录。")}</p>
          </div>
          ${authState.loading ? "" : `
            <form id="authLoginForm" class="auth-form">
              <label>
                账号
                <input id="authUsernameInput" type="text" autocomplete="username" required />
              </label>
              <label>
                密码
                <input id="authPasswordInput" type="password" autocomplete="current-password" required />
              </label>
              <button class="primary-button" type="submit">登录</button>
              <p class="auth-message">${escapeHtml(message === authRequiredMessage ? "" : message)}</p>
            </form>
          `}
        </section>
      `;
    }

    function showLogoutOverlay() {
      const overlay = ensureOverlay("logoutOverlay");
      overlay.innerHTML = `
        <section class="logout-card" role="status" aria-live="polite">
          <span class="logout-spinner" aria-hidden="true"></span>
          <strong>正在退出...</strong>
        </section>
      `;
    }

    function removeLogoutOverlay() {
      query("#logoutOverlay")?.remove();
    }

    function removeAuthOverlay() {
      query("#authOverlay")?.remove();
    }

    function unlockAuth() {
      documentRef.body.classList.remove("auth-locked");
    }

    function ensureOverlay(id) {
      let overlay = query(`#${id}`);
      if (!overlay) {
        overlay = documentRef.createElement("div");
        overlay.id = id;
        documentRef.body.appendChild(overlay);
      }
      return overlay;
    }

    return {
      renderAuthScreen,
      renderAuthOverlayHtml,
      showLogoutOverlay,
      removeLogoutOverlay,
      removeAuthOverlay,
      unlockAuth
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiAuthView = api;
})(typeof window !== "undefined" ? window : globalThis);
