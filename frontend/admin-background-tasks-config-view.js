(function initWikiAdminBackgroundTasksConfigView(global) {
  const utils = global.WikiAdminViewUtils || (typeof require === "function" ? require("./admin-view-utils.js") : {});
  const { renderOption } = utils;

  function renderBackgroundTasksConfigForm({ runtimeConfig, escapeHtml }) {
    const tasks = runtimeConfig?.backgroundTasks || {};
    const reports = runtimeConfig?.financingReports || {};
    const profile = runtimeConfig?.companyProfileV2 || {};
    const subscribedIndustries = normalizeSubscribedIndustriesForView(tasks.subscribedIndustries);
    return `
      <p class="muted">这些任务由独立后台进程运行，不挂在 Web 请求上；保存后下一轮检查自动生效。</p>
      <div class="task-toggle-list">
        <div class="task-toggle-card">
          <div>
            <strong>Wiki 自动清洗</strong>
            <span class="muted">自动清理确定性格式问题和低风险内容问题。</span>
          </div>
          <select id="runtimeWikiLintWorkerEnabledInput">
            ${renderOption("1", "启用", tasks.wikiLintEnabled || "1", escapeHtml)}
            ${renderOption("0", "禁用", tasks.wikiLintEnabled || "1", escapeHtml)}
          </select>
        </div>
        <div class="task-toggle-card">
          <div>
            <strong>投融资报告 Worker</strong>
            <span class="muted">自动生成周报、中国/海外/医疗/AI 月报和半年一次的中国年度趋势报告。</span>
          </div>
          <select id="runtimeFinancingReportWorkerEnabledInput">
            ${renderOption("1", "启用", reports.enabled || "0", escapeHtml)}
            ${renderOption("0", "禁用", reports.enabled || "0", escapeHtml)}
          </select>
        </div>
        <div class="task-toggle-card">
          <div>
            <strong>公司档案 V2</strong>
            <span class="muted">off 关闭；shadow 只记录差异；write 才保存结构化档案。</span>
          </div>
          <select id="runtimeCompanyProfileV2ModeInput">
            ${renderOption("", "未配置（有效状态 off）", profile.mode || "", escapeHtml)}
            ${renderOption("off", "关闭", profile.mode || "", escapeHtml)}
            ${renderOption("shadow", "Shadow", profile.mode || "", escapeHtml)}
            ${renderOption("write", "写入", profile.mode || "", escapeHtml)}
          </select>
        </div>
        <div class="task-toggle-card">
          <div>
            <strong>公司档案定点修复</strong>
            <span class="muted">只有档案模式为 write 时才会消费已持久化的修复任务。</span>
          </div>
          <select id="runtimeCompanyProfileV2RemediationEnabledInput">
            ${renderOption("", "未配置（有效状态禁用）", profile.remediationEnabled || "", escapeHtml)}
            ${renderOption("1", "启用", profile.remediationEnabled || "", escapeHtml)}
            ${renderOption("0", "禁用", profile.remediationEnabled || "", escapeHtml)}
          </select>
        </div>
      </div>
      <div class="runtime-config-form compact-config-form">
        <label>检查间隔（分钟）
          <input id="runtimeWikiLintIntervalMinutesInput" type="number" min="1" max="1440" value="${escapeHtml(tasks.wikiLintIntervalMinutes || "10")}" autocomplete="off" />
        </label>
        <label>订阅行业
          <input id="runtimeSubscribedIndustriesInput" type="text" value="${escapeHtml(subscribedIndustries)}" autocomplete="off" />
        </label>
      </div>
      <p class="muted">多个行业用逗号、顿号或换行分隔；融资雷达会把这些行业加入发现查询。</p>
      <div class="runtime-config-form compact-config-form">
        <label>V2 修复最大尝试次数（1–5）
          <input id="runtimeCompanyProfileV2MaxAttemptsInput" type="number" min="1" max="5" value="${escapeHtml(profile.maxAttempts || "")}" autocomplete="off" />
        </label>
        <label>V2 修复最大延期周期（0–12）
          <input id="runtimeCompanyProfileV2MaxDeferredCyclesInput" type="number" min="0" max="12" value="${escapeHtml(profile.maxDeferredCycles || "")}" autocomplete="off" />
        </label>
      </div>
      <p class="muted">按当前 env 计算的有效模式：${escapeHtml(profile.effectiveMode || "off")}；修复消费：${profile.effectiveRemediationEnabled ? "启用" : "禁用"}。输入为空表示 env 未配置，不会用默认值伪装成已配置值。保存后需重启 Web 服务和 ingest worker。</p>
      <div class="runtime-config-form compact-config-form">
        <label>报告检查间隔（分钟）
          <input id="runtimeFinancingReportPollMinutesInput" type="number" min="5" max="1440" value="${escapeHtml(reports.pollMinutes || "30")}" autocomplete="off" />
        </label>
        <label>启动后检查
          <select id="runtimeFinancingReportRunOnStartInput">
            ${renderOption("1", "启用", reports.runOnStart || "0", escapeHtml)}
            ${renderOption("0", "禁用", reports.runOnStart || "0", escapeHtml)}
          </select>
        </label>
        <label>周报开关
          <select id="runtimeFinancingReportWeeklyEnabledInput">
            ${renderOption("1", "启用", reports.weeklyEnabled || "1", escapeHtml)}
            ${renderOption("0", "禁用", reports.weeklyEnabled || "1", escapeHtml)}
          </select>
        </label>
        <label>周报星期（0=周日，5=周五）
          <input id="runtimeFinancingReportWeeklyRunDayInput" type="number" min="0" max="6" value="${escapeHtml(reports.weeklyRunDay || "5")}" autocomplete="off" />
        </label>
        <label>周报时间
          <input id="runtimeFinancingReportWeeklyRunAtInput" type="time" value="${escapeHtml(reports.weeklyRunAt || "09:00")}" autocomplete="off" />
        </label>
        <label>周报回看天数
          <input id="runtimeFinancingReportWeeklyLookbackDaysInput" type="number" min="1" max="31" value="${escapeHtml(reports.weeklyLookbackDays || "7")}" autocomplete="off" />
        </label>
        <label>月报开关
          <select id="runtimeFinancingReportMonthlyEnabledInput">
            ${renderOption("1", "启用", reports.monthlyEnabled || "1", escapeHtml)}
            ${renderOption("0", "禁用", reports.monthlyEnabled || "1", escapeHtml)}
          </select>
        </label>
        <label>月报日期（固定每月 1 日，统计上个自然月）
          <input id="runtimeFinancingReportMonthlyRunDaysInput" type="text" value="${escapeHtml(reports.monthlyRunDays || "")}" autocomplete="off" />
        </label>
        <label>月报时间
          <input id="runtimeFinancingReportMonthlyRunAtInput" type="time" value="${escapeHtml(reports.monthlyRunAt || "09:30")}" autocomplete="off" />
        </label>
        <label>月报回看天数
          <input id="runtimeFinancingReportMonthlyLookbackDaysInput" type="number" min="7" max="62" value="${escapeHtml(reports.monthlyLookbackDays || "31")}" autocomplete="off" />
        </label>
        <label>年报开关
          <select id="runtimeFinancingReportSemiannualEnabledInput">
            ${renderOption("1", "启用", reports.semiannualEnabled || "1", escapeHtml)}
            ${renderOption("0", "禁用", reports.semiannualEnabled || "1", escapeHtml)}
          </select>
        </label>
        <label>年报月份
          <input id="runtimeFinancingReportSemiannualRunMonthsInput" type="text" value="${escapeHtml(reports.semiannualRunMonths || "1,7")}" autocomplete="off" />
        </label>
        <label>年报日期
          <input id="runtimeFinancingReportSemiannualRunDayInput" type="number" min="1" max="31" value="${escapeHtml(reports.semiannualRunDay || "1")}" autocomplete="off" />
        </label>
        <label>年报时间
          <input id="runtimeFinancingReportSemiannualRunAtInput" type="time" value="${escapeHtml(reports.semiannualRunAt || "10:00")}" autocomplete="off" />
        </label>
        <label>年报回看天数
          <input id="runtimeFinancingReportSemiannualLookbackDaysInput" type="number" min="180" max="730" value="${escapeHtml(reports.semiannualLookbackDays || "365")}" autocomplete="off" />
        </label>
      </div>
      <p class="muted">默认周五生成过去 7 天周报；每月 1 日和 16 日分别生成过去 31 天的中国、海外、医疗和 AI 月报；每年 1 月和 7 月 1 日生成过去 365 天中国年度趋势报告。</p>
      <div class="model-actions">
        <button class="primary-button" type="button" data-save-runtime-config="backgroundTasks">保存后台任务配置</button>
      </div>
    `;
  }

  function normalizeSubscribedIndustriesForView(value) {
    if (Array.isArray(value)) return value.filter(Boolean).join("、");
    return String(value || "").trim();
  }

  const api = { renderBackgroundTasksConfigForm, normalizeSubscribedIndustriesForView };
  global.WikiAdminBackgroundTasksConfigView = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
