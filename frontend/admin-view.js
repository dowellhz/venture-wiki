(function initWikiAdminView(global) {
  if (typeof require === "function" && typeof module !== "undefined" && module.exports) {
    require("./admin-view-utils.js");
    require("./admin-search-config-view.js");
    require("./admin-background-tasks-config-view.js");
    require("./admin-model-config-view.js");
    require("./admin-audit-trail-view.js");
    require("./admin-maintenance-view.js");
  }

  const ADMIN_SENSITIVE_CONTAINER_IDS = [
    "crawlerConfig",
    "backgroundTaskConfig",
    "modelConfig",
    "userManagementConfig",
    "auditLog",
    "companyTaxonomyConfig",
    "wikiLintPanel"
  ];

  const searchConfigView = global.WikiAdminSearchConfigView;
  const backgroundTasksConfigView = global.WikiAdminBackgroundTasksConfigView;
  const modelConfigView = global.WikiAdminModelConfigView;
  const auditTrailView = global.WikiAdminAuditTrailView;
  const maintenanceView = global.WikiAdminMaintenanceView;
  const utils = global.WikiAdminViewUtils;

  function renderAdminView({
    $,
    connectors,
    modelConfig,
    runtimeConfig,
    feishuTestResult,
    modelTestResult,
    webSearchTestResult,
    auditEvents,
    lintFindings,
    lintExecutions,
    lintRuns,
    lintConfig,
    lintHealth,
    lintPage,
    factAudit,
    remediation,
    taxonomy,
    taxonomyEditorMessage,
    auth,
    activeView = "admin",
    escapeHtml
  }) {
    if (activeView === "user") {
      clearAdminSensitiveDom($);
      global.WikiAdminUserManagementView.renderUserManagement({ $, auth, escapeHtml });
      return;
    }
    if (activeView !== "admin" && activeView !== "feishu") {
      clearAdminSensitiveDom($);
      return;
    }
    if (activeView === "feishu") {
      clearAdminSensitiveDom($, { keepFeishu: true });
      const connectorContainer = $("#connectorList");
      if (connectorContainer) connectorContainer.innerHTML = global.WikiAdminFeishuConfigView.renderFeishuConfigForm({ runtimeConfig, connectors, feishuTestResult, escapeHtml });
      return;
    }
    clearAdminSensitiveDom($);
    mountAdminConfigPanels($, renderAdminConfigPanelsHtml({
      modelConfig,
      runtimeConfig,
      modelTestResult,
      webSearchTestResult,
      escapeHtml
    }));
    maintenanceView.renderWikiLintPanel({ $, lintFindings, lintExecutions, lintRuns, lintConfig, lintHealth, lintPage, factAudit, remediation, escapeHtml });
    maintenanceView.renderCompanyTaxonomyConfig({ $, taxonomy, taxonomyEditorMessage, escapeHtml });
    auditTrailView.renderAuditTrail({ $, auditEvents, escapeHtml });
  }

  function renderAdminConfigPanelsHtml({
    modelConfig,
    runtimeConfig,
    modelTestResult,
    webSearchTestResult,
    escapeHtml
  }) {
    return {
      crawlerConfig: renderConfigDisclosure({
        title: "展开搜索参数",
        description: "搜索总开关、站内搜索、WebSearch 和 Deep Research",
        html: searchConfigView.renderCrawlerConfigForm({ runtimeConfig, webSearchTestResult, escapeHtml }),
        escapeHtml
      }),
      backgroundTaskConfig: renderConfigDisclosure({
        title: "展开后台任务参数",
        description: "Wiki 清洗、投融资报告 Worker 和报告排期",
        html: backgroundTasksConfigView.renderBackgroundTasksConfigForm({ runtimeConfig, escapeHtml }),
        escapeHtml
      }),
      modelConfig: modelConfig ? renderConfigDisclosure({
        title: "模型连接与测试",
        description: "主模型、Agentic QA、API Key 和一致性状态",
        open: true,
        html: modelConfigView.renderModelConfigForm({
        modelConfig,
        runtimeConfig,
        modelTestResult,
        webSearchTestResult,
        escapeHtml
        }),
        escapeHtml
      }) : `<div class="empty">模型配置仅在 Node 后端模式下可见</div>`
    };
  }

  function renderConfigDisclosure({ title, description, html, open = false, escapeHtml }) {
    return `
      <details class="compact-settings-details admin-config-details" ${open ? "open" : ""}>
        <summary><span>${escapeHtml(title)}</span><span>${escapeHtml(description)}</span></summary>
        ${html}
      </details>
    `;
  }

  function mountAdminConfigPanels($, panels = {}) {
    Object.entries(panels).forEach(([id, html]) => {
      const node = $("#" + id);
      if (node) node.innerHTML = html;
    });
  }

  function clearAdminSensitiveDom($, options = {}) {
    ADMIN_SENSITIVE_CONTAINER_IDS.forEach((id) => {
      const node = $("#" + id);
      if (node) node.innerHTML = "";
    });
    if (!options.keepFeishu) {
      const connector = $("#connectorList");
      if (connector) connector.innerHTML = "";
    }
  }

  global.WikiAdminView = {
    renderAdminView,
    renderAdminConfigPanelsHtml,
    renderCompanyTaxonomyConfig: maintenanceView.renderCompanyTaxonomyConfig,
    auditLabel: auditTrailView.auditLabel,
    auditDetail: auditTrailView.auditDetail,
    formatAuditTime: utils.formatAuditTime,
    renderAuditTrail: auditTrailView.renderAuditTrail,
    auditEventTypeGroup: auditTrailView.auditEventTypeGroup,
    formatModelTestResult: utils.formatModelTestResult,
    renderAuditTrailHtml: auditTrailView.renderAuditTrailHtml,
    renderWikiLintPanel: maintenanceView.renderWikiLintPanel
  };
})(typeof window !== "undefined" ? window : globalThis);
