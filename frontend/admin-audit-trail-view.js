(function initWikiAdminAuditTrailView(global) {
  const utils = global.WikiAdminViewUtils || (typeof require === "function" ? require("./admin-view-utils.js") : {});
  const { formatAuditTime } = utils;

  function renderAuditTrail({ $, auditEvents = [], escapeHtml }) {
    const container = $("#auditLog");
    if (!container) return;
    const activeBefore = container.dataset.auditType || "all";
    const { html, active } = renderAuditTrailHtml({ auditEvents, activeBefore, escapeHtml });
    container.dataset.auditType = active;
    container.innerHTML = html;
    bindAuditTabs(container);
  }

  function renderAuditTrailHtml({ auditEvents = [], activeBefore = "all", escapeHtml }) {
    const tabs = buildAuditTabs(auditEvents);
    const active = tabs.some((tab) => tab.key === activeBefore && tab.count > 0) ? activeBefore : "all";
    const html = auditEvents.length ? [
      '<div class="audit-tabs" role="tablist" aria-label="溯源与审计类型">' + tabs.map((tab) => [
        '<button class="audit-tab ' + (tab.key === active ? 'active' : '') + '" type="button" data-audit-type="' + escapeHtml(tab.key) + '" role="tab" aria-selected="' + (tab.key === active ? 'true' : 'false') + '">',
        '<span>' + escapeHtml(tab.label) + '</span>',
        '<strong>' + escapeHtml(String(tab.count)) + '</strong>',
        '</button>'
      ].join('')).join('') + '</div>',
      '<div class="audit-tab-panels">' + auditEvents.map((event) => renderAuditEventRow(event, active, escapeHtml)).join('') + '</div>'
    ].join('') : '<div class="empty">暂无审计事件</div>';
    return { html, active };
  }

  function buildAuditTabs(auditEvents = []) {
    const definitions = auditTabDefinitions();
    return definitions.map((tab) => ({
      ...tab,
      count: tab.key === "all" ? auditEvents.length : auditEvents.filter((event) => auditEventTypeGroup(event.type) === tab.key).length
    })).filter((tab) => tab.key === "all" || tab.count > 0);
  }

  function auditTabDefinitions() {
    return [
      { key: "all", label: "全部" },
      { key: "ingest", label: "入库更新" },
      { key: "ai", label: "AI 修正" },
      { key: "feishu", label: "飞书" },
      { key: "qa", label: "问答" },
      { key: "lint", label: "清洗" },
      { key: "crawl", label: "抓取" },
      { key: "system", label: "系统" },
      { key: "other", label: "其他" }
    ];
  }

  function renderAuditEventRow(event, active, escapeHtml) {
    const group = auditEventTypeGroup(event.type);
    const hidden = active !== "all" && active !== group;
    return [
      '<div class="audit-row ' + (hidden ? 'hidden' : '') + '" data-audit-group="' + escapeHtml(group) + '">',
      '<div class="audit-row-head">',
      '<strong>' + escapeHtml(auditLabel(event.type)) + '</strong>',
      '<span class="muted">' + escapeHtml(formatAuditTime(event.at)) + ' · ' + escapeHtml(event.detail?.actor || "系统") + '</span>',
      '</div>',
      '<p class="audit-row-detail">' + escapeHtml(auditDetail(event)) + '</p>',
      '</div>'
    ].join('');
  }

  function bindAuditTabs(container) {
    const tabs = Array.from(container.querySelectorAll("[data-audit-type]"));
    const rows = Array.from(container.querySelectorAll("[data-audit-group]"));
    tabs.forEach((tab) => {
      tab.addEventListener("click", () => {
        const type = tab.dataset.auditType || "all";
        container.dataset.auditType = type;
        tabs.forEach((item) => {
          const active = item.dataset.auditType === type;
          item.classList.toggle("active", active);
          item.setAttribute("aria-selected", active ? "true" : "false");
        });
        rows.forEach((row) => row.classList.toggle("hidden", type !== "all" && row.dataset.auditGroup !== type));
      });
    });
  }

  function auditLabel(type) {
    return {
      "materials.ingest": "资料入库",
      "materials.ingest.blocked": "入库阻止",
      "draft.create": "生成草稿",
      "draft.approve": "发布条目",
      "draft.approve.blocked": "发布阻止",
      "company.quality_gate": "公司质量门禁",
      "draft.reject": "退回草稿",
      "draft.auto_fix": "AI 修正",
      "entry.regenerate": "重新生成",
      "entry.source.remove": "删除来源",
      "state.write": "数据写入",
      "model.deepseek.test.success": "模型测试成功",
      "model.deepseek.test.failure": "模型测试失败",
      "qa.deepseek.success": "问答成功",
      "qa.deepseek.failure": "问答失败",
      "qa.deepseek.fallback": "问答回退",
      "connector.feishu.ingest": "飞书入库",
      "connector.feishu.ignored": "飞书忽略",
      "connector.feishu.test_received": "飞书测试消息",
      "connector.feishu.test.success": "飞书测试成功",
      "connector.feishu.test.failure": "飞书测试失败",
      "connector.feishu.long_connection.ready": "飞书长连接就绪",
      "connector.feishu.long_connection.error": "飞书长连接错误",
      "connector.feishu.long_connection.start": "飞书长连接启动",
      "connector.feishu.long_connection.stop": "飞书长连接停止",
      "runtime.config.update": "配置更新",
      "company.research": "公司补全",
      "company.auto_fetch": "公司自动抓取",
      "company.search.failure": "公司检索失败",
      "crawler.provider.success": "抓取成功",
      "crawler.provider.failure": "抓取失败",
      "company.fetch.failure": "网页抓取失败",
      "wiki.lint.run": "清洗检查",
      "wiki.lint.skip": "清洗跳过",
      "wiki.lint.apply": "应用修正",
      "wiki.lint.apply.failure": "修正失败",
      "wiki.lint.research": "补充检索",
      "wiki.lint.config": "清洗配置",
      "us_company.radar.china_company_archived": "US 中国公司归档",
      "us_company.radar.china_company_restored": "US 中国公司恢复",
      "us_company.radar.china_company_confirmed": "US 中国公司确认"
    }[type] || type || "未知事件";
  }

  function auditEventTypeGroup(type) {
    const value = String(type || "");
    if (value.startsWith("connector.feishu")) return "feishu";
    if (["materials.ingest", "directory.sync", "entry.regenerate", "draft.approve", "draft.reject", "draft.approve.blocked", "materials.ingest.blocked", "company.quality_gate"].includes(value)) return "ingest";
    if (value.startsWith("model.deepseek") || value === "draft.auto_fix") return "ai";
    if (value.startsWith("qa.") || value.startsWith("observability.qa")) return "qa";
    if (value.startsWith("wiki.lint")) return "lint";
    if (value.startsWith("crawler.") || value.startsWith("company.fetch") || value.startsWith("company.search") || value.startsWith("us_company.radar") || value === "company.auto_fetch" || value === "company.research") return "crawl";
    if (value.startsWith("state.") || value.startsWith("model.deepseek.test")) return "system";
    return "other";
  }

  const auditDetailFormatters = {
    "directory.sync": (d) => `新增草稿 ${d.addedDrafts || 0} 个：${(d.files || []).join("、") || "无"}`,
    "materials.ingest": (d) => `新增草稿 ${d.addedDrafts || 0} 个：${(d.files || []).join("、") || "无"}`,
    "model.deepseek.success": (d) => `文件「${d.file || ""}」已由 ${d.model || "DeepSeek"} 处理`,
    "model.deepseek.fallback": (d) => `文件「${d.file || ""}」回退本地规则：${d.reason || ""}`,
    "model.deepseek.test.success": (d) => `${d.model || "DeepSeek"} 连通，耗时 ${d.latencyMs || 0} ms`,
    "model.deepseek.test.failure": (d) => `${d.model || "DeepSeek"} 测试失败：${d.reason || ""}`,
    "qa.deepseek.success": (d) => `问题「${d.question || ""}」已回答，引用 ${d.citations || 0} 个`,
    "qa.deepseek.fallback": (d) => `问题「${d.question || ""}」回退本地检索：${d.reason || ""}`,
    "company.research": (d) => `公司「${d.companyName || ""}」生成补全草稿，抓取来源 ${d.fetchedUrls || 0} 个`,
    "company.auto_fetch": (d) => `公司「${d.companyName || ""}」自动抓取网页 ${d.fetchedUrls || 0} 个，候选来源 ${d.candidateUrls || 0} 个`,
    "company.search.failure": (d) => `公司「${d.companyName || ""}」检索失败：${d.reason || ""}`,
    "crawler.provider.success": (d) => `公司「${d.companyName || ""}」通过 ${d.actor || "互联网搜索"} 返回来源 ${d.urls || 0} 个`,
    "crawler.provider.failure": (d) => `公司「${d.companyName || ""}」调用 ${d.actor || "互联网搜索"} 失败：${d.reason || ""}`,
    "company.fetch.failure": (d) => `抓取 ${d.url || ""} 失败：${d.reason || ""}`,
    "draft.approve": (d) => `发布条目「${d.title || ""}」，来源 ${d.sourceIds?.length || 0} 个`,
    "materials.ingest.blocked": (d) => `公司「${d.companyName || ""}」没有可用来源，已阻止生成草稿：${d.reason || ""}`,
    "draft.approve.blocked": (d) => `草稿「${d.title || ""}」没有可用证据，已阻止发布：${d.reason || ""}`,
    "company.quality_gate": (d) => `草稿「${d.title || ""}」质量门禁：${d.decision || ""}，评分 ${d.qualityScore || 0}，问题 ${(d.findings || []).join("、") || "无"}`,
    "draft.reject": (d) => `退回草稿「${d.title || ""}」`,
    "entry.regenerate": (d) => `条目「${d.title || ""}」已重新生成待更新内容，来源 ${d.sources || 0} 个`,
    "wiki.lint.run": (d) => `发现待处理 ${d.open || 0} 个，已收敛 ${d.resolved || 0} 个，自动成功 ${d.autoApplySucceeded || 0} 个，失败 ${d.autoApplyFailed || 0} 个`,
    "wiki.lint.skip": (d) => `内容未变化，跳过清洗；健康分 ${d.healthScore || 100}`,
    "wiki.lint.apply": (d) => `应用 ${d.category || ""} 候选 ${d.candidateId || ""}：${d.status || ""}`,
    "wiki.lint.apply.failure": (d) => `应用 ${d.category || ""} 失败：${d.reason || ""}`,
    "wiki.lint.research": (d) => `条目「${d.title || ""}」已生成补充更新内容 ${d.addedDrafts || 0} 个`,
    "wiki.lint.config": (d) => `模式切换为 ${d.mode || ""}，自动候选：${(d.autoApplyKinds || []).join("、")}`,
    "state.write": (d) => `条目 ${d.entries || 0} 个，草稿 ${d.drafts || 0} 个`,
    "us_company.radar.china_company_archived": (d) => `高置信度中国公司归档 ${d.count || 0} 个`,
    "us_company.radar.china_company_restored": (d) => `候选「${d.companyName || d.candidateId || ""}」已恢复并标记为分类误判`,
    "us_company.radar.china_company_confirmed": (d) => `候选「${d.companyName || d.candidateId || ""}」已确认归档`
  };

  function auditDetail(event) {
    const detail = event.detail || {};
    return auditDetailFormatters[event.type]?.(detail) || JSON.stringify(detail);
  }

  const api = { renderAuditTrail, renderAuditTrailHtml, auditLabel, auditDetail, auditEventTypeGroup };
  global.WikiAdminAuditTrailView = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
