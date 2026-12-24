(function initWikiAdminUserManagementView(global) {
  const SECRET_INPUT_ATTRS = 'class="admin-secret-input" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" data-lpignore="true" data-1p-ignore="true" data-form-type="other"';

  function renderUserManagement({ $, auth = {}, escapeHtml }) {
    const container = $("#userManagementConfig");
    if (!container) return;
    const currentUser = auth.user || {};
    const isAdmin = String(currentUser.username || "").trim().toLowerCase() === "admin";
    if (!isAdmin) {
      const username = currentUser.username || "";
      container.innerHTML = `
        <div class="user-management-shell">
          <header class="user-management-header">
            <h2>用户</h2>
            <span>当前账号</span>
          </header>
          <section class="user-management-section">
            <h3>修改密码</h3>
            <article class="user-management-card">
              <div class="user-management-identity">
                <span class="user-management-avatar">${escapeHtml((username || "?").slice(0, 1).toUpperCase())}</span>
                <div>
                  <strong>${escapeHtml(username)}</strong>
                  <p>${escapeHtml(currentUser.role || "user")} · 启用</p>
                </div>
              </div>
              <label class="user-management-password">新密码
                <input type="text" data-auth-secret="${escapeHtml(username)}" placeholder="新密码" ${SECRET_INPUT_ATTRS} />
              </label>
              <div class="user-management-actions">
                <button class="ghost-button user-management-action-button" type="button" data-auth-change-password="${escapeHtml(username)}">修改密码</button>
              </div>
            </article>
            <div class="user-management-create-actions">
              <span>${escapeHtml(auth.message || "")}</span>
            </div>
          </section>
        </div>
      `;
      return;
    }
    const users = Array.isArray(auth.users) ? auth.users : [];
    container.innerHTML = `
      <div class="user-management-shell">
        <header class="user-management-header">
          <h2>用户</h2>
          <span>${escapeHtml(String(users.length))} 个账号</span>
        </header>
        <section class="user-management-section">
          <h3>已有用户</h3>
          <div class="user-management-list">
            ${users.map((user) => {
              const username = user.username || "";
              const canDelete = username !== "admin" && username !== currentUser.username;
              return `
                <article class="user-management-card">
                  <div class="user-management-identity">
                    <span class="user-management-avatar">${escapeHtml((username || "?").slice(0, 1).toUpperCase())}</span>
                    <div>
                      <strong>${escapeHtml(username)}</strong>
                      <p>${escapeHtml(user.role || "admin")} · ${user.enabled === false ? "停用" : "启用"}</p>
                    </div>
                  </div>
                  <label class="user-management-password">新密码
                    <input type="text" data-auth-secret="${escapeHtml(username)}" placeholder="新密码" ${SECRET_INPUT_ATTRS} />
                  </label>
                  <div class="user-management-actions">
                    <button class="ghost-button user-management-action-button" type="button" data-auth-change-password="${escapeHtml(username)}">修改密码</button>
                    ${canDelete ? `<button class="danger-button user-management-action-button" type="button" data-auth-delete-user="${escapeHtml(username)}">删除</button>` : `<span class="user-management-action-spacer"></span>`}
                  </div>
                </article>
              `;
            }).join("") || '<div class="empty">暂无用户</div>'}
          </div>
        </section>
        <section class="user-management-section user-management-new-user">
          <h3>添加新用户</h3>
          <div class="user-management-create-grid">
            <label>新增用户名
              <input id="authNewUsernameInput" type="text" placeholder="请输入用户名" autocomplete="off" />
            </label>
            <label>初始密码
              <span class="user-management-password-wrap">
                <input id="authNewCredentialInput" type="text" placeholder="请输入初始密码" ${SECRET_INPUT_ATTRS} />
                <span class="user-management-eye" aria-hidden="true"></span>
              </span>
            </label>
          </div>
          <div class="user-management-create-actions">
            <button class="primary-button" type="button" data-auth-create-user ${auth.pendingUserAction ? "disabled" : ""}>${auth.pendingUserAction ? "新增中..." : "增加用户"}</button>
            <span>${escapeHtml(auth.message || "")}</span>
          </div>
        </section>
      </div>
    `;
  }

  global.WikiAdminUserManagementView = { renderUserManagement };
})(window);
