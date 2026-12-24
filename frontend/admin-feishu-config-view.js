(function initWikiAdminFeishuConfigView(global) {
  const SECRET_INPUT_ATTRS = 'autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" data-lpignore="true" data-1p-ignore="true" data-form-type="other"';

  function renderFeishuConfigForm({ runtimeConfig, connectors = [], feishuTestResult, escapeHtml }) {
    const feishu = runtimeConfig?.feishu || {};
    const connections = Array.isArray(feishu.connections) ? feishu.connections : [];
    const longStatus = connectors.find((connector) => connector.name === "飞书长连接") || {};
    const longState = String(longStatus.state || "");
    const isLongRunning = Boolean(longStatus.enabled && ["starting", "connecting", "connected", "reconnecting"].includes(longState));
    const longAction = isLongRunning ? "stop" : "start";
    const longButtonLabel = isLongRunning ? "停止" : "连接";
    const longDisabled = !isLongRunning && feishu.subscriptionMode !== "long_connection";
    return `
        <p class="muted">已添加的飞书连接默认收起；密钥字段保留掩码不改时，不会覆盖真实值。当前服务使用第一条启用连接。</p>
        <div class="feishu-config-status">
          <span>长连接状态：${escapeHtml(longStatus.status || "未知")}</span>
          <button class="ghost-button compact-button" type="button" data-feishu-long-action="${escapeHtml(longAction)}" ${longDisabled ? "disabled" : ""}>${escapeHtml(longButtonLabel)}</button>
        </div>
        <div class="feishu-connection-list">
          ${connections.length ? connections.map((connection, index) => renderFeishuConnectionItem(connection, index, feishuTestResult, longStatus, escapeHtml)).join("") : `<div class="empty compact-empty">还没有已保存的飞书连接</div>`}
        </div>
        <div class="feishu-new-connection">
          <h4>新增飞书连接</h4>
          ${renderFeishuConnectionForm({ id: "", name: "", enabled: "1", subscriptionMode: "long_connection", baseUrl: "https://open.feishu.cn" }, "new", escapeHtml, true)}
        </div>
        <div class="model-actions">
          <button class="primary-button" type="button" data-save-runtime-config="feishu">保存飞书配置</button>
        </div>
    `;
  }

  function renderFeishuConnectionItem(connection, index, feishuTestResult, longStatus, escapeHtml) {
    const status = connection.enabled === "1" ? "启用" : "禁用";
    const appStatus = connection.appIdConfigured && connection.appSecretConfigured ? "凭证已配置" : "凭证不完整";
    const testStatus = feishuConnectionTestStatus(feishuTestResult, index, connection, longStatus);
    return `
      <div class="feishu-connection-card" data-feishu-connection-card="${escapeHtml(String(index))}">
        <div class="feishu-connection-summary">
          <div>
            <strong>${escapeHtml(connection.name || `飞书 ${index + 1}`)}</strong>
            <span class="muted"><span class="status-dot ${escapeHtml(testStatus.className)}"></span>${escapeHtml(testStatus.label)} · ${escapeHtml(status)} · ${escapeHtml(appStatus)} · ${escapeHtml(connection.subscriptionMode || "默认模式")}</span>
          </div>
          <div class="row-actions">
            <button class="ghost-button compact-button" type="button" data-feishu-test-target="${escapeHtml(String(index))}">测试飞书</button>
            <button class="ghost-button compact-button" type="button" data-feishu-edit-target="${escapeHtml(String(index))}">修改</button>
            <button class="danger-button compact-button" type="button" data-feishu-delete-target="${escapeHtml(String(index))}">删除</button>
          </div>
        </div>
        ${renderFeishuConnectionForm(connection, String(index), escapeHtml, false)}
      </div>
    `;
  }

  function feishuConnectionTestStatus(result, index, connection, longStatus) {
    const longConnection = Array.isArray(longStatus?.connections) ? longStatus.connections.find((item) => Number(item.index) === index) : null;
    if (result?.pending && Number(result.connectionIndex) === index) return { className: "warning", label: "连接中" };
    if (Number(result?.connectionIndex) === index) return result.ok
      ? { className: result.sent ? "ok" : "warning", label: result.sent ? "测试已发送" : "凭证正常，未找到单聊用户" }
      : { className: "error", label: "连接失败" };
    if (connection.enabled === "1" && connection.subscriptionMode === "long_connection" && longConnection?.state === "connected") return { className: "ok", label: "已连接" };
    if (connection.enabled === "1" && connection.subscriptionMode === "long_connection" && longConnection?.lastError) return { className: "error", label: "连接失败" };
    if (connection.enabled === "1" && connection.subscriptionMode === "long_connection" && longConnection?.enabled) return { className: "warning", label: longConnection.status || "连接中" };
    if (connection.enabled === "1" && !connection.testReceiveId) return { className: "warning", label: "未配置测试接收 ID" };
    if (connection.enabled === "1") return { className: "warning", label: "未测试" };
    return { className: "error", label: "未启用" };
  }

  function renderFeishuConnectionForm(connection, key, escapeHtml, expanded) {
    return `
      <div class="runtime-config-form feishu-connection-form ${expanded ? "" : "is-collapsed"}" data-feishu-connection="${escapeHtml(key)}">
        <input type="hidden" data-feishu-field="id" value="${escapeHtml(connection.id || "")}" />
        <label>连接名称
          <input type="text" data-feishu-field="name" value="${escapeHtml(connection.name || "")}" autocomplete="off" />
        </label>
        <label>启用状态
          <select data-feishu-field="enabled">
            ${renderOption("1", "启用", connection.enabled || "1", escapeHtml)}
            ${renderOption("0", "禁用", connection.enabled || "1", escapeHtml)}
          </select>
        </label>
        <label>订阅模式
          <select data-feishu-field="subscriptionMode">
            ${renderOption("", "默认", connection.subscriptionMode || "", escapeHtml)}
            ${renderOption("long_connection", "长连接", connection.subscriptionMode || "", escapeHtml)}
            ${renderOption("webhook", "事件回调", connection.subscriptionMode || "", escapeHtml)}
          </select>
        </label>
        <label>App ID
          <input type="text" data-feishu-secret="appId" value="${escapeHtml(connection.appIdConfigured ? connection.appIdMask : "")}" data-current-mask="${escapeHtml(connection.appIdConfigured ? connection.appIdMask : "")}" ${SECRET_INPUT_ATTRS} />
        </label>
        <label>App Secret
          <input type="text" data-feishu-secret="appSecret" value="${escapeHtml(connection.appSecretConfigured ? connection.appSecretMask : "")}" data-current-mask="${escapeHtml(connection.appSecretConfigured ? connection.appSecretMask : "")}" ${SECRET_INPUT_ATTRS} />
        </label>
        <label class="feishu-verification-field ${connection.subscriptionMode === "webhook" ? "" : "is-hidden"}">Verification Token
          <input type="text" data-feishu-secret="verificationToken" value="${escapeHtml(connection.verificationTokenConfigured ? connection.verificationTokenMask : "")}" data-current-mask="${escapeHtml(connection.verificationTokenConfigured ? connection.verificationTokenMask : "")}" ${SECRET_INPUT_ATTRS} />
        </label>
        <div class="form-row-actions">
          <button class="primary-button compact-button" type="button" data-feishu-confirm-target="${escapeHtml(key)}">${key === "new" ? "确定新增" : "确定"}</button>
        </div>
      </div>
    `;
  }

  function renderOption(value, label, current, escapeHtml) {
    const safeValue = normalizeOptionValue(value);
    const safeLabel = normalizeOptionValue(label) || safeValue || "未命名";
    return `<option value="${escapeHtml(safeValue)}" ${normalizeOptionValue(current) === safeValue ? "selected" : ""}>${escapeHtml(safeLabel)}</option>`;
  }

  function normalizeOptionValue(value) {
    if (value === undefined || value === null) return "";
    return String(value);
  }

  global.WikiAdminFeishuConfigView = { renderFeishuConfigForm };
})(window);
