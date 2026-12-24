(function initWikiAdminMaintenanceView(global) {
  function renderWikiLintPanel({ $, lintFindings = [], lintExecutions = [], lintRuns = [], lintConfig = {}, lintHealth = {}, lintPage = null, factAudit = null, remediation = null, escapeHtml }) {
    const container = $("#wikiLintPanel");
    if (!container) return;
    const mode = lintConfig.mode || "trust-ai", remediationEnabled = lintConfig.remediationEnabled === true, remediationAutoApply = lintConfig.remediationAutoApply === true;
    const openFindings = (lintFindings || []).filter((item) => item.status !== "resolved");
    const openTotal = Number.isFinite(Number(lintHealth.open))
      ? Number(lintHealth.open)
      : Number(lintPage?.findings?.total || openFindings.length);
    const executionTotal = Number(lintPage?.executions?.total || lintExecutions.length || 0);
    const latestRun = (lintRuns || [])[0] || null;
    container.innerHTML = `
      <div class="wiki-lint-toolbar">
        <div class="model-actions">
          <button class="ghost-button" type="button" data-fact-audit-page="">刷新状态</button>
          <button id="runWikiLintBtn" class="primary-button" type="button">立即复检</button>
          <button class="ghost-button compact-button ${mode === "trust-ai" ? "active" : ""}" type="button" data-wiki-lint-mode="trust-ai">信任 AI</button>
          <button class="ghost-button compact-button ${mode === "review-first" ? "active" : ""}" type="button" data-wiki-lint-mode="review-first">人工确认</button>
          <button class="ghost-button compact-button ${remediationEnabled ? "active" : ""}" type="button" data-wiki-lint-remediation="remediationEnabled" data-value="${remediationEnabled ? "0" : "1"}">AI 补全</button><button class="ghost-button compact-button ${remediationAutoApply ? "active" : ""}" type="button" data-wiki-lint-remediation="remediationAutoApply" data-value="${remediationAutoApply ? "0" : "1"}">自动应用</button>
        </div>
        <p class="muted">后台会自动清理确定性问题；AI 补全只处理开放清洗项，自动应用仅限质量门禁通过的白名单字段。健康分：${escapeHtml(String(lintHealth.score ?? 100))} · 待处理 ${escapeHtml(String(openTotal))} 个${latestRun ? " · 最近运行：" + escapeHtml(lintRunStatusLabel(latestRun.status)) : ""}</p>
      </div>
      ${renderFactAuditStatus(factAudit, escapeHtml)}
      ${renderRemediationStatus(remediation, escapeHtml)}
      <div class="audit-tab-panels">
        ${openFindings.slice(0, 20).map((finding) => renderWikiLintFinding(finding, escapeHtml)).join("") || '<div class="empty">暂无待处理清洗项</div>'}
      </div>
      ${lintExecutions?.length ? `<details class="qa-trace-panel"><summary>执行记录 <span>${escapeHtml(String(executionTotal))}</span></summary><div class="qa-trace-list">${lintExecutions.slice(0, 10).map((item) => `<div class="qa-trace-hit"><b>${escapeHtml(lintExecutionStatusLabel(item.status))}</b><p>${escapeHtml(item.title || item.category || "清洗执行")}</p><small>${escapeHtml(item.error || item.reason || "")}</small></div>`).join("")}</div></details>` : ""}
    `;
  }

  function renderRemediationStatus(page, escapeHtml) {
    if (!page) return "";
    const labels = { waiting: "等待中", queued: "排队中", running: "修复中", recovering: "等待恢复", failed: "执行失败", blocked: "需要核验", cancelled: "已取消", completed: "已有修复结果", saved: "内容已保存", resolved: "问题已解决" };
    const reasons = { candidate_identity_required: "公司与候选的关联需要核验", history_required: "修复历史不完整，需要核验",
      sources_unavailable: "关联来源缺失，需要核验", no_automatic_plan: "当前问题没有自动修复方案", automation_disabled: "自动修复未开启", awaiting_reconciliation: "等待后台续排",
      finding_resolved: "当前问题已标记解决", finding_not_open: "问题已关闭或待审核，后台不会自动续排",
      lease_or_deadline_expired: "执行租约或时限已到，需要恢复核验", deadline_exceeded: "执行时限已到", retry_delay: "重试冷却中",
      awaiting_worker: "等待工作进程领取", completed_record_missing: "任务已结束，但完成记录缺失", review_required: "补丁已保留，等待审核",
      finding_remaining: "复检确认原问题仍存在，已保存正文保留", reaudit_evidence_insufficient: "复检证据不足，原问题和已保存正文均保留",
      reaudit_required: "补丁已保存，原问题尚未完成复检", saved_result_only: "仅代表该次修复结果，不证明当前正文全部问题已解决",
      retry_exhausted: "累计次数或时限已耗尽", budget_or_identity_blocked: "原任务预算或身份需要核验", cancelled: "任务已取消",
      inconsistent_result: "任务与结果状态不一致", unknown_job_state: "任务状态无法识别" };
    const actions = { wait: "等待后台调度", wait_recovery: "检查恢复进度", inspect_result: "查看已有正文与修复结果",
      review_finding: "核对问题与证据", inspect_history: "核对历史任务与产物", inspect_budget: "核对原任务预算", verify_identity: "核对公司关联",
      enable_automation: "如需自动续排，可开启 AI 补全", none: "无需操作" };
    const fieldLabel = value => value?.startsWith("sections.") ? value.slice(9) : ({ summary: "简介", citations: "引用" }[value] || value || "问题");
    return `<details class="qa-trace-panel" open><summary>雷达公司自动修复</summary>
      <p class="muted">读取时间：${escapeHtml(page.observedAt || "")} · 自动续排${page.enabled ? "已开启" : "未开启"}。以下为本页问题及任务状态。</p>
      ${(page.items || []).map(item => `<div class="qa-trace-hit"><b>${escapeHtml(item.title || item.entryId)}</b>${(item.tasks || []).map(task => `
        <p>${escapeHtml(fieldLabel(task.targetField))} · ${escapeHtml(labels[task.status] || "未知")} · ${escapeHtml(reasons[task.reason] || task.reason || "")}</p>
        ${task.error ? `<p>${escapeHtml(task.error)}</p>` : ""}
        <small>${task.attempt ? `第 ${escapeHtml(String(task.attempt))} / ${escapeHtml(String(task.retryLimit))} 次尝试 · ` : ""}${escapeHtml(actions[task.nextAction] || "核对任务状态")}${task.nextRunAt ? ` · 最早执行时间：${escapeHtml(task.nextRunAt)}` : ""}</small>`).join("")}</div>`).join("") || '<p class="muted">本页没有关联的雷达修复问题。</p>'}
      <button class="ghost-button compact-button" type="button" data-remediation-page="">刷新首页</button>
      ${page.hasMore ? `<button class="ghost-button compact-button" type="button" data-remediation-page="${escapeHtml(page.nextCursor)}">下一页</button>` : ""}</details>`;
  }

  function renderFactAuditStatus(page, escapeHtml) {
    if (!page) return "";
    const labels = { not_scheduled: "尚未入队", queued: "排队中", waiting: "等待重试", running: "审计中", recovering: "等待恢复", failed: "执行失败", blocked: "需要核验", cancelled: "已取消", completed: "已有审计结果" };
    const reasons = { candidate_identity_required: "公司与候选的关联需要核验", history_required: "任务历史不完整，需要核验", sources_unavailable: "关联来源缺失，无法审计",
      awaiting_reconciliation: "等待后台巡检", completed_record_missing: "任务已结束，但完成记录缺失", deadline_exceeded: "执行时限已到", lease_expired: "执行租约已过期",
      retry_delay: "重试冷却中", awaiting_worker: "等待工作进程领取", submitted_input_only: "仅代表该次送审结果，不证明当前正文已通过", review_design_changed: "审计范围已更新，历史结果需要复核", cancelled: "任务已取消", unknown_job_state: "任务状态无法识别", execution_failed: "执行失败" };
    return `<details class="qa-trace-panel" open><summary>雷达公司事实审计</summary>
      <p class="muted">读取时间：${escapeHtml(page.observedAt || "")}。以下为本页任务状态。</p>
      ${(page.items || []).map(item => `<div class="qa-trace-hit"><b>${escapeHtml(item.title || item.entryId)}</b> · ${escapeHtml(labels[item.status] || "未知")}
        <p>${escapeHtml(item.error || reasons[item.reason] || item.reason || "")}</p>
        ${item.attempt ? `<small>第 ${escapeHtml(String(item.attempt))} / ${escapeHtml(String(item.retryLimit))} 次尝试${item.nextRunAt ? ` · 最早重试时间：${escapeHtml(item.nextRunAt)}` : ""}</small>` : ""}</div>`).join("") || '<p class="muted">本页没有关联的已发布雷达公司。</p>'}
      <button class="ghost-button compact-button" type="button" data-fact-audit-page="">刷新首页</button>
      ${page.hasMore ? `<button class="ghost-button compact-button" type="button" data-fact-audit-page="${escapeHtml(page.nextCursor)}">下一页</button>` : ""}</details>`;
  }

  function renderWikiLintFinding(finding, escapeHtml) {
    const statusOnly = finding.category === "fact_audit_status";
    const candidates = statusOnly ? [] : (finding.candidates || []), remediationPatch = statusOnly ? null : finding.detail?.remediation?.patch;
    const audit = finding.detail?.auditProjection;
    const reviewActions = audit?.jobId && audit?.inputRevision ? `<label>处理原因<textarea data-fact-audit-reason maxlength="2000" rows="2"></textarea></label>
      <p class="muted">${escapeHtml(finding.detail?.auditReview?.reason || "")}</p>
      ${[["acknowledge", "记录不修复原因"], ["require_review", "需人工核验"], ["reopen", "重新处理"]].map(([action, label]) =>
        `<button class="ghost-button compact-button" type="button" data-fact-audit-review="${escapeHtml(finding.id)}" data-action="${action}" data-job-id="${escapeHtml(audit.jobId)}" data-input-revision="${escapeHtml(audit.inputRevision)}" data-review-version="${Number(audit.reviewVersion || 0)}">${label}</button>`).join("")}` : "";
    return `
      <div class="audit-row">
        <strong>${escapeHtml(finding.title || finding.category || "清洗项")}</strong>
        <p class="muted">${escapeHtml(finding.severity || "info")} · ${escapeHtml(finding.entryTitle || finding.entryId || "")}</p>
        <p>${escapeHtml(finding.message || finding.reason || finding.preview || "")}</p>
        <div class="model-actions">
          ${remediationPatch ? `<button class="ghost-button compact-button" type="button" data-wiki-lint-apply-remediation="${escapeHtml(finding.id || "")}">应用 AI 修补</button>` : ""}
          ${candidates.slice(0, 3).map((candidate) => `<button class="ghost-button compact-button" type="button" data-wiki-lint-apply="${escapeHtml(finding.id || "")}" data-candidate-id="${escapeHtml(candidate.id || "")}">应用修正</button>`).join("")}
          ${candidates.some(candidate => candidate.kind === "web_research") ? `<button class="ghost-button compact-button" type="button" data-wiki-lint-research="${escapeHtml(finding.id || "")}">补充检索</button>` : ""}
          ${reviewActions}
        </div>
      </div>
    `;
  }

  function renderCompanyTaxonomyConfig({ $, taxonomy = [], taxonomyEditorMessage = "", escapeHtml }) {
    const container = $("#companyTaxonomyConfig");
    if (!container) return;
    const text = JSON.stringify(taxonomy || [], null, 2);
    container.innerHTML = `
      <details class="compact-settings-details admin-config-details taxonomy-config-details">
        <summary><span>编辑分类目录</span><span>仅在调整公司一级、二级分类时使用</span></summary>
        <div class="taxonomy-editor">
          <p class="muted">格式：JSON 数组。每项包含一级类目 <code>level1</code> 和二级类目数组 <code>level2</code>。保存后公司目录和 AI 分类提示都会使用这份配置。</p>
          <textarea id="companyTaxonomyInput" spellcheck="false">${escapeHtml(text)}</textarea>
          <div class="model-actions">
            <button id="saveCompanyTaxonomyBtn" class="primary-button" type="button">保存公司分类</button>
            <button id="resetCompanyTaxonomyBtn" class="ghost-button" type="button">恢复默认</button>
            <span class="muted">${escapeHtml(taxonomyEditorMessage || "")}</span>
          </div>
        </div>
      </details>
    `;
  }

  function lintRunStatusLabel(status) {
    return { succeeded: "已完成", skipped: "已跳过", failed: "失败" }[status] || status || "未知";
  }

  function lintExecutionStatusLabel(status) {
    return { succeeded: "成功", skipped: "跳过", failed: "失败" }[status] || status || "未知";
  }

  const api = {
    renderWikiLintPanel,
    renderWikiLintFinding,
    renderFactAuditStatus,
    renderRemediationStatus,
    renderCompanyTaxonomyConfig,
    lintRunStatusLabel,
    lintExecutionStatusLabel
  };
  global.WikiAdminMaintenanceView = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
