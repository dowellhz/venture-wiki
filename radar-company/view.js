(function initFinancingRadarView(global) {
  const candidateView = typeof require === "function"
    ? require("./candidate-view.js")
    : global.WikiFinancingRadarCandidateView;

  function renderFinancingRadarView({
    $,
    status,
    actionResult,
    radarFilter = "active",
    escapeHtml,
    formatAuditTime
  }) {
    const root = $("#financingRadarView");
    if (!root) return;
    const config = status?.config || {};
    const metrics = status?.metrics || {};
    const candidates = Array.isArray(status?.candidates) ? status.candidates : [];
    const candidateMetrics = candidateView.buildRadarCandidateMetrics(candidates);
    const filteredCandidates = candidateView.filterRadarCandidates(candidates, radarFilter);
    const ingestJobs = Array.isArray(status?.ingestJobs) ? status.ingestJobs : [];
    const runs = Array.isArray(status?.runs) ? status.runs : [];
    root.innerHTML = `
      <div class="radar-layout">
        <section class="panel radar-control-panel">
          <div class="panel-head">
            <h3>雷达管理</h3>
            <span class="count-pill">${escapeHtml(config.enabled === "1" ? "计划扫描已启用" : "计划扫描已停止")}</span>
          </div>
          ${renderStatusGrid({ status, metrics, escapeHtml, formatAuditTime })}
          ${renderThroughput(metrics.throughput, escapeHtml, formatAuditTime, metrics.publications)}
          ${(status?.health?.reasons || []).map(reason => `<p role="status">${escapeHtml(reason.detail)}</p>`).join("")}
          ${renderArtifactMetrics(metrics.artifacts, escapeHtml, formatAuditTime)}
          ${renderConfigForm({ config, escapeHtml })}
          <div class="model-actions radar-actions">
            <button class="primary-button" type="button" data-radar-save>保存雷达配置</button>
            <button class="ghost-button" type="button" data-radar-action="scan">立即扫描</button>
            <button class="ghost-button" type="button" data-radar-action="${config.enabled === "1" ? "stop" : "start"}">${config.enabled === "1" ? "停止" : "启用计划"}</button>
            <button class="ghost-button" type="button" data-radar-action="reset-stuck">清理卡住状态</button>
            <button class="ghost-button" type="button" data-radar-action="retry-failed">失败项重新排队</button>
            <button class="ghost-button danger-button" type="button" data-radar-action="clear-failed">移除失败候选</button>
            <button class="ghost-button" type="button" data-radar-refresh>刷新</button>
          </div>
          ${renderActionResult(actionResult, escapeHtml)}
        </section>

        ${renderRecoveries(status?.recoveries, escapeHtml, formatAuditTime)}
        ${renderNotifications(status?.notifications, escapeHtml, formatAuditTime)}

        <section class="panel">
          <div class="panel-head">
            <h3>候选融资事件</h3>
            <span class="count-pill">${escapeHtml(`${filteredCandidates.length} / ${candidates.length}`)}</span>
          </div>
          ${candidateView.renderRadarCandidateFilters(radarFilter, candidateMetrics, candidates.length, escapeHtml)}
          ${candidateView.renderCandidateTable(filteredCandidates, escapeHtml, formatAuditTime)}
        </section>

        <section class="panel">
          <div class="panel-head">
            <h3>企业入库任务</h3>
            <span class="count-pill">${escapeHtml(String(ingestJobs.length))}</span>
          </div>
          ${candidateView.renderIngestJobs(ingestJobs, escapeHtml, formatAuditTime)}
        </section>

        <section class="panel">
          <div class="panel-head">
            <h3>运行记录</h3>
            <span class="count-pill">${escapeHtml(String(runs.length))}</span>
          </div>
          ${renderRuns(runs, escapeHtml, formatAuditTime)}
        </section>

      </div>
    `;
  }

  function renderNotifications(notifications, escapeHtml, formatAuditTime) {
    if (!notifications?.available) return '<section class="panel"><h3>飞书通知诊断</h3><p class="muted">通知诊断暂不可用，不能据此判断没有异常。</p></section>';
    const counts = notifications.counts || {};
    const records = Array.isArray(notifications.records) ? notifications.records : [];
    return `<section class="panel"><div class="panel-head"><h3>飞书通知诊断</h3>
      <span class="count-pill">发送中 ${Number(counts.notifying || 0)} · 送达不确定 ${Number(counts.uncertain || 0)} · 等待安全重试 ${Number(counts.retryable || 0)} · 记录为已通知 ${Number(counts.notified || 0)}</span></div>
      <p class="muted">已通知依据持久化记录，历史记录尚未逐条核验，不代表用户已读。发送中超过 ${Math.ceil(Number(notifications.staleAfterMs) / 60000)} 分钟仍无确认，按送达不确定展示；系统不会自行猜测或自动重发。核对飞书后，可确认已送达，或确认未送达并只开放一次新的发送所有权。</p>
      ${records.length ? `<div class="table-wrap"><table><thead><tr><th>公司 / 任务</th><th>状态</th><th>最近记录</th><th>错误</th><th>核对</th></tr></thead><tbody>
        ${records.map(record => `<tr><td>${escapeHtml(record.companyKey || record.jobId || record.notifyKey)}</td>
          <td>${record.deliveryStatus === "notifying" ? "发送中" : record.deliveryStatus === "retryable" ? "等待安全重试" : "送达不确定"}</td>
          <td>${escapeHtml(record.updatedAt ? formatAuditTime(record.updatedAt) : "—")}</td>
          <td>${escapeHtml(record.notifyResult?.error || "尚无完整送达确认")}</td>
          <td>${record.deliveryStatus === "uncertain" ? `<button type="button" class="text-button" data-radar-action="confirm-notification-delivered" data-radar-notify-key="${escapeHtml(record.notifyKey)}" data-radar-notify-revision="${escapeHtml(String(record.revision))}">确认已送达</button>
            <button type="button" class="text-button" data-radar-action="retry-notification-after-verification" data-radar-notify-key="${escapeHtml(record.notifyKey)}" data-radar-notify-revision="${escapeHtml(String(record.revision))}">确认未送达并重试</button>` : "—"}</td></tr>`).join("")}
      </tbody></table></div>` : '<p class="muted">暂无未确认通知。</p>'}
      ${notifications.hasMore ? '<p class="muted">仅显示最早的部分记录，总量以上方统计为准。</p>' : ''}
    </section>`;
  }

  function renderRecoveries(recoveries, escapeHtml, formatAuditTime) {
    if (!recoveries?.available) return "";
    const records = Array.isArray(recoveries.records) ? recoveries.records : [];
    const counts = recoveries.counts || [];
    const count = status => Number(counts.find(item => item.status === status)?.count || 0);
    return `<section class="panel">
      <div class="panel-head"><h3>入库恢复</h3><span class="count-pill">自动等待 ${count("pending")} · 待处理 ${count("waiting")}</span></div>
      ${records.length ? `<div class="table-wrap"><table><thead><tr><th>公司</th><th>状态</th><th>原因</th><th>恢复尝试</th><th>下次处理</th><th>操作</th></tr></thead><tbody>
        ${records.map(item => `<tr>
          <td>${escapeHtml(item.companyName || "候选记录不可用")}</td>
          <td>${item.status === "waiting" ? "等待重试" : "自动恢复中"}</td>
          <td>${escapeHtml(item.error || item.reason || "")}</td>
          <td>${escapeHtml(String(item.totalAttempts || item.attempts || 0))}</td>
          <td>${item.status === "pending" && item.nextActionAt ? escapeHtml(formatAuditTime(item.nextActionAt)) : "—"}</td>
          <td>${item.status === "waiting" ? `<button type="button" class="text-button" data-radar-action="retry-recovery" data-radar-recovery-id="${escapeHtml(item.taskId)}" data-radar-recovery-revision="${escapeHtml(String(item.revision))}">重试恢复</button>` : "—"}</td>
        </tr>`).join("")}
      </tbody></table></div><p class="muted">显示最早的 ${records.length} 项未完成恢复。重试会保留已有正文和生成次数。</p>` : '<p class="muted">暂无待恢复任务。</p>'}
    </section>`;
  }

  function renderStatusGrid({ status, metrics, escapeHtml, formatAuditTime }) {
    const latestRun = status?.latestRun || {};
    const schedule = status?.schedule || {};
    const processCount = Number(schedule.processCount || 0);
    return `
      <div class="radar-status-grid">
        <div><span>最近扫描</span><strong>${escapeHtml(latestRun.at ? formatAuditTime(latestRun.at) : "暂无")}</strong></div>
        <div><span>下次运行</span><strong>${escapeHtml(schedule.nextRunAt ? formatAuditTime(schedule.nextRunAt) : "未计划")}</strong></div>
        <div><span>Worker</span><strong>${escapeHtml(processCount ? `运行中 · ${processCount}` : "未运行")}</strong></div>
        <div><span>候选</span><strong>${escapeHtml(String(metrics.totalCandidates || 0))}</strong></div>
        <div><span>入库成功状态</span><strong>${escapeHtml(String(metrics.autoIngestSucceeded || 0))}</strong></div>
        <div><span>失败</span><strong>${escapeHtml(String(metrics.autoIngestFailed || 0))}</strong></div>
        <div><span>飞书通知</span><strong>${escapeHtml(String(metrics.feishuNotified || 0))}</strong></div>
        <div><span>最近结果</span><strong>${escapeHtml(latestRun.found !== undefined ? `发现 ${latestRun.found} / 保留窗口 ${latestRun.stored}` : "暂无")}</strong></div>
      </div>
    `;
  }

  function renderThroughput(metrics, escapeHtml, formatAuditTime, publications) {
    if (!metrics) return "";
    const counts = [
      ...(publications ? [["今日新增公司", publications.today], ["昨日新增公司", publications.yesterday],
        ["近 24 小时新增公司", publications.last24h]] : []),
      ["近 7 天首次发现", metrics.discovered7d], ["近 7 天发布或更新", metrics.published7d],
      ["近 7 天归档", metrics.archived7d], ["已到派发时间", metrics.ready],
      ["等待新证据", metrics.waitingEvidence],
      ["最早待补证候选", metrics.oldestWaitingEvidenceAt ? formatAuditTime(metrics.oldestWaitingEvidenceAt) : "—"]
    ];
    return `<div class="radar-status-grid">${counts.map(([label, value]) =>
      `<div><span>${label}</span><strong>${escapeHtml(String(value))}</strong></div>`
    ).join("")}</div>`;
  }

  function renderArtifactMetrics(artifacts, escapeHtml, formatAuditTime) {
    if (!artifacts) return '<p class="muted">关联产物尚未核对。</p>';
    const fields = [
      ["关联已发布公司", "candidatesWithPublishedCompany"],
      ["保留草稿", "candidatesWithDraftRecord"],
      ["失败但保留草稿", "failedWithDraftRecord"],
      ["草稿引用缺失", "missingDraftReferences"],
      ["公司引用未确认", "unverifiedCompanyReferences"],
      ["发布状态缺少公司关联", "publishedWithoutLinkedCompany"]
    ];
    return `<div class="radar-status-grid">${fields.map(([label, key]) =>
      `<div><span>${escapeHtml(label)}</span><strong>${escapeHtml(String(artifacts[key] ?? "未核对"))}</strong></div>`
    ).join("")}</div>
      <p class="muted">按当前候选关联计数，同一公司可关联多个候选；不是新增公司数。草稿记录存在不代表正文完整。
      核对时间：${escapeHtml(artifacts.observedAt ? formatAuditTime(artifacts.observedAt) : "未知")}</p>`;
  }

  function renderConfigForm({ config, escapeHtml }) {
    return `
      <div class="runtime-config-form radar-config-form">
        <label>计划扫描
          <select id="radarEnabledInput">
            ${renderOption("1", "启用", config.enabled || "0", escapeHtml)}
            ${renderOption("0", "禁用", config.enabled || "0", escapeHtml)}
          </select>
        </label>
        <label>运行周期（小时）
          <input id="radarIntervalHoursInput" type="number" min="1" max="168" value="${escapeHtml(config.intervalHours || "6")}" autocomplete="off" />
        </label>
        <label>每日运行时间
          <input id="radarRunAtInput" type="time" value="${escapeHtml(config.runAt || "")}" autocomplete="off" />
        </label>
        <label>启动后自动跑
          <select id="radarRunOnStartInput">
            ${renderOption("1", "启用", config.runOnStart || "0", escapeHtml)}
            ${renderOption("0", "禁用", config.runOnStart || "0", escapeHtml)}
          </select>
        </label>
        <label>回看天数
          <input id="radarLookbackDaysInput" type="number" min="1" max="730" value="${escapeHtml(config.lookbackDays || "7")}" autocomplete="off" />
        </label>
        <label>最多候选
          <input id="radarMaxCandidatesInput" type="number" min="5" max="100" value="${escapeHtml(config.maxCandidates || "30")}" autocomplete="off" />
        </label>
        <label>自动入库
          <select id="radarAutoIngestInput">
            ${renderOption("1", "启用", config.autoIngestEnabled || "1", escapeHtml)}
            ${renderOption("0", "禁用", config.autoIngestEnabled || "1", escapeHtml)}
          </select>
        </label>
        <label>单次入库上限
          <input id="radarAutoIngestMaxInput" type="number" min="1" max="20" value="${escapeHtml(config.autoIngestMaxPerRun || "1")}" autocomplete="off" />
        </label>
        <label>更新已有公司
          <select id="radarAutoUpdateExistingInput">
            ${renderOption("1", "启用", config.autoUpdateExisting || "1", escapeHtml)}
            ${renderOption("0", "禁用", config.autoUpdateExisting || "1", escapeHtml)}
          </select>
        </label>
        <label>飞书通知
          <select id="radarFeishuNotifyInput">
            ${renderOption("1", "启用", config.feishuNotifyEnabled || "1", escapeHtml)}
            ${renderOption("0", "禁用", config.feishuNotifyEnabled || "1", escapeHtml)}
          </select>
        </label>
        <label>搜索超时（秒）
          <input id="radarSearchTimeoutInput" type="number" min="5" max="180" value="${escapeHtml(config.searchTimeoutSeconds || "30")}" autocomplete="off" />
        </label>
      </div>
      <p class="muted">每日运行时间为空时按运行周期扫描；填写后按当天时间触发。立即扫描不受计划扫描开关影响。雷达搜索来源跟随配置页的搜索配置。</p>
    `;
  }

  function renderRuns(runs, escapeHtml, formatAuditTime) {
    if (!runs.length) return `<div class="empty">暂无运行记录</div>`;
    return `
      <div class="radar-run-list">
        ${runs.slice(0, 20).map((run) => `
          <div class="radar-run-item">
            <strong>${escapeHtml(formatAuditTime(run.at))}</strong>
            <span>${escapeHtml(run.reason || "scheduled")}</span>
            <span>回看 ${escapeHtml(String(run.lookbackDays || "-"))} 天</span>
            <span>发现 ${escapeHtml(String(run.found ?? "-"))} / 保留窗口 ${escapeHtml(String(run.stored ?? "-"))}</span>
          </div>
        `).join("")}
      </div>
    `;
  }

  function renderActionResult(result, escapeHtml) {
    if (!result) return "";
    if (result.pending) return `<p class="muted">正在执行...</p>`;
    if (result.ok) return `<p class="success-text">${escapeHtml(result.message || "操作完成")}</p>`;
    return `<p class="danger-text">${escapeHtml(result.error || "操作失败")}</p>`;
  }

  function renderOption(value, label, current, escapeHtml) {
    return `<option value="${escapeHtml(value)}"${String(current) === String(value) ? " selected" : ""}>${escapeHtml(label)}</option>`;
  }

  global.WikiFinancingRadarView = { renderFinancingRadarView };
})(window);
