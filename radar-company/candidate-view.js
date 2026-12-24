{
  const radarCandidateViewGlobal = typeof window !== "undefined" ? window : globalThis;
  function renderIngestJobs(jobs = [], escapeHtml, formatAuditTime) {
    if (!jobs.length) return `<div class="empty">暂无企业入库任务</div>`;
    return `
      <div class="radar-ingest-job-list">
        ${jobs.map((job) => {
          const title = job.payload?.companyName || job.result?.entryTitle || job.result?.companyName || job.jobId || job.id || "企业入库";
          const text = job.displayMode === "company-ingest" ? companyIngestJobText(job) : simpleJobText(job);
          const presentation = jobStatusPresentation(job);
          const at = job.progress?.updatedAt || job.completedAt || job.updatedAt || job.startedAt || "";
          const entryId = job.result?.entryId || "";
          return `
            <article class="radar-ingest-job-row">
              <div>
                <strong>${escapeHtml(title)}</strong>
                <p>${escapeHtml(text || "后台任务")}</p>
              </div>
              <div class="radar-ingest-job-meta">
                <span class="radar-candidate-status ${escapeHtml(presentation.tone)}">${escapeHtml(presentation.label)}</span>
                <time>${escapeHtml(at ? formatAuditTime(at) : "")}</time>
                ${entryId ? `<button class="text-button" type="button" data-entry="${escapeHtml(entryId)}">查看</button>` : ""}
              </div>
            </article>
          `;
        }).join("")}
      </div>
    `;
  }

  function renderCandidateTable(candidates, escapeHtml, formatAuditTime) {
    if (!candidates.length) return `<div class="empty">暂无候选融资事件</div>`;
    return `
      <div class="source-table-wrap">
        <table class="source-table radar-table">
          <thead>
            <tr>
              <th>公司</th>
              <th>融资</th>
              <th>投资方</th>
              <th>来源</th>
              <th>发现时间</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            ${candidates.slice(0, 80).map((item) => `
              <tr>
                <td><strong>${escapeHtml(item.companyName || "-")}</strong><p>${escapeHtml(item.industry || "")}</p></td>
                <td>
                  <div class="radar-financing-line">
                    <span>${escapeHtml([item.financingDate, item.round, item.amount].filter(Boolean).join(" · ") || "-")}</span>
                    ${renderCandidateStatusBadge(item, escapeHtml)}
                  </div>
                  ${renderCandidateJobProgress(item, escapeHtml, formatAuditTime)}
                  ${renderManualEvidenceExecution(item, escapeHtml, formatAuditTime)}
                </td>
                <td>${escapeHtml(item.investors || "-")}</td>
                <td>${item.sourceUrl ? `<a href="${escapeHtml(item.sourceUrl)}" target="_blank" rel="noreferrer">${escapeHtml(shortUrl(item.sourceUrl))}</a>` : "-"}</td>
                <td>${escapeHtml(item.discoveredAt ? formatAuditTime(item.discoveredAt) : "-")}</td>
                <td>${renderCandidateActions(item, escapeHtml)}</td>
              </tr>
            `).join("")}
          </tbody>
        </table>
      </div>
    `;
  }

  function renderManualEvidenceExecution(item, escapeHtml, formatAuditTime) {
    const status = item.manualEvidenceExecution;
    if (!status) return "";
    return `<div class="radar-candidate-evidence-status" role="status">
      <strong>${escapeHtml(status.label || "证据处理")}</strong>
      ${status.sourceCount !== null && status.sourceCount !== undefined ? `<p>本次已确认 ${escapeHtml(status.sourceCount)} 个来源</p>` : ""}
      ${status.detail ? `<p>${escapeHtml(status.detail)}</p>` : ""}
      ${status.nextRetryAt ? `<p>下次重试时间：${escapeHtml(formatAuditTime(status.nextRetryAt))}</p>` : ""}
      ${status.error ? `<p>原因：${escapeHtml(status.error)}</p>` : ""}
      ${status.receipt?.committedAt ? `<p>最近保存：${escapeHtml(formatAuditTime(status.receipt.committedAt))}</p>` : ""}
    </div>`;
  }

  function renderRadarCandidateFilters(current, metrics, total, escapeHtml) {
    const options = [
      ["active", "待处理", metrics.active],
      ["all", "全部", total],
      ["pending", "待入库", metrics.pending],
      ["blocked", "待补/阻塞", metrics.blocked],
      ["ingesting", "入库中", metrics.ingesting],
      ["retrying", "重试中", metrics.retrying],
      ["succeeded", "已入库", metrics.succeeded],
      ["existing", "已存在", metrics.existing],
      ["failed", "失败", metrics.failed]
    ];
    return `
      <div class="segmented-control financing-radar-filter" aria-label="融资雷达候选筛选">
        ${options.map(([value, label, count]) => `
          <button type="button" class="${String(current || "active") === value ? "active" : ""}" data-radar-filter="${escapeHtml(value)}">${escapeHtml(label)} <span>${escapeHtml(String(count || 0))}</span></button>
        `).join("")}
      </div>
    `;
  }

  function buildRadarCandidateMetrics(candidates = []) {
    return {
      active: candidates.filter(isActiveCandidate).length,
      pending: candidates.filter(isPendingCandidate).length,
      blocked: candidates.filter(isBlockedCandidate).length,
      ingesting: candidates.filter(isIngestingCandidate).length,
      retrying: candidates.filter((item) => item.autoIngestStatus === "retrying").length,
      succeeded: candidates.filter(isSucceededCandidate).length,
      existing: candidates.filter(isExistingCandidate).length,
      failed: candidates.filter(isFailedCandidate).length
    };
  }

  function filterRadarCandidates(candidates = [], filter = "active") {
    const normalized = String(filter || "active");
    if (normalized === "active") return candidates.filter(isActiveCandidate);
    if (normalized === "pending") return candidates.filter(isPendingCandidate);
    if (normalized === "blocked") return candidates.filter(isBlockedCandidate);
    if (normalized === "ingesting") return candidates.filter(isIngestingCandidate);
    if (normalized === "retrying") return candidates.filter((item) => item.autoIngestStatus === "retrying");
    if (normalized === "succeeded") return candidates.filter(isSucceededCandidate);
    if (normalized === "existing") return candidates.filter(isExistingCandidate);
    if (normalized === "failed") return candidates.filter(isFailedCandidate);
    return candidates;
  }

  function isActiveCandidate(item = {}) {
    return !isSucceededCandidate(item)
      && !isExistingCandidate(item)
      && !isFailedCandidate(item)
      && !isBlockedCandidate(item);
  }

  function isPendingCandidate(item = {}) {
    return !item.autoIngestStatus && !isBlockedCandidate(item) && !isSucceededCandidate(item) && !isExistingCandidate(item);
  }

  function isBlockedCandidate(item = {}) {
    return Boolean(item.autoIngestBlock?.blocked)
      && (item.workflow?.outcome === "blocked" || !item.autoIngestStatus || item.autoIngestStatus === "suppressed")
      && !isSucceededCandidate(item)
      && !isExistingCandidate(item);
  }

  function isIngestingCandidate(item = {}) {
    return item.autoIngestStatus === "running";
  }

  function isSucceededCandidate(item = {}) {
    return item.autoIngestStatus === "succeeded" || Boolean(item.entryId || item.autoIngestEntryId);
  }

  function isExistingCandidate(item = {}) {
    return /已存在/.test(String(item.status || "")) && !isSucceededCandidate(item);
  }

  function isFailedCandidate(item = {}) {
    if (item.workflow?.outcome === "blocked") return false;
    if (item.workflow?.stage === "terminal_failed") return true;
    return item.autoIngestStatus === "failed";
  }

  function renderCandidateActions(item, escapeHtml) {
    const actions = [];
    if (item.autoIngestStatus === "failed" && !["evidence_pending", "manual_review"].includes(item.workflow?.stage)) {
      actions.push(`<button class="text-button" type="button" data-radar-action="retry-candidate" data-radar-candidate-id="${escapeHtml(item.id || "")}">重新排队</button>`);
    }
    if (item.autoIngestStatus === "suppressed") {
      actions.push(`<button class="text-button" type="button" data-radar-action="restore-deleted-candidate" data-radar-candidate-id="${escapeHtml(item.id || "")}">允许重新入库</button>`);
    }
    if (isBlockedCandidate(item) && ["source-evidence-not-ready", "source_evidence_not_ready", "source_evidence_exhausted", "structured_evidence_insufficient"].includes(item.autoIngestBlock?.code)) {
      actions.push(`
        <div class="radar-evidence-url-form">
          <textarea data-radar-evidence-urls="${escapeHtml(item.id || "")}" rows="2" placeholder="每行一个 URL"></textarea>
          <button class="ghost-button compact-button" type="button" data-radar-action="submit-evidence-urls" data-radar-candidate-id="${escapeHtml(item.id || "")}">补证据</button>
          ${Array.isArray(item.manualEvidenceUrls) && item.manualEvidenceUrls.length ? `<button class="ghost-button compact-button" type="button" data-radar-action="reevaluate-evidence" data-radar-candidate-id="${escapeHtml(item.id || "")}">重新评估已保存证据</button>` : ""}
        </div>
      `);
    }
    if (item.entryId) {
      actions.push(`<button class="text-button" type="button" data-entry="${escapeHtml(item.entryId)}">查看</button>`);
    }
    return actions.length ? actions.join("") : "-";
  }

  function candidateStatusLabel(item = {}) {
    const parts = isBlockedCandidate(item) || isFailedCandidate(item) ? [] : [item.status || "待处理"];
    if (item.autoIngestStatus === "running") parts.push("入库中");
    if (item.autoIngestStatus === "succeeded") parts.push("已入库");
    if (item.autoIngestStatus === "retrying") {
      const queueText = candidateQueueText(item);
      parts.push(`${queueText || `等待再次入库 ${item.autoIngestAttempts || 0}/10`}：${item.autoIngestError || "未知"}`);
    }
    if (isFailedCandidate(item)) parts.push(`失败：${item.autoIngestError || "未知"}`);
    if (item.autoIngestStatus === "suppressed") parts.push("已删除，禁止自动重建");
    if (isBlockedCandidate(item)) {
      const block = item.autoIngestBlock || {};
      parts.push(`自动入库阻塞：${[block.label, block.detail].filter(Boolean).join("：") || "原因未知"}`);
    }
    if (item.manualEvidenceEvaluation?.status) {
      const evaluation = item.manualEvidenceEvaluation;
      parts.push(evaluation.ready
        ? `手工证据已通过结构化评估（${evaluation.supportingSourceUrls?.length || 0} 个有效来源）`
        : `手工证据评估未通过：${evaluation.missing?.join("、") || evaluation.error || "原因未知"}`);
    }
    if (!item.autoIngestStatus) {
      const queueText = candidateQueueText(item);
      if (queueText) parts.push(queueText);
    }
    const jobText = candidateJobProgressText(item);
    if (jobText) parts.push(`后台任务：${jobText}`);
    if (item.feishuNotifiedAt) parts.push("已通知飞书");
    return parts.join(" · ");
  }

  function candidateQueueText(item = {}) {
    const queue = item.autoIngestQueue || {};
    if (queue.state === "scheduled") return `计划重试 ${queue.nextRetryAt || item.autoIngestNextRetryAt || ""}`.trim();
    if (queue.state === "waiting-for-slot") {
      return `等待并发槽位（队列第 ${queue.position || 1} 位，运行 ${queue.activeJobs || 0}/${queue.maxActiveJobs || 1}）`;
    }
    if (queue.state === "ready") return `等待自动入库（队列第 ${queue.position || 1} 位）`;
    return "";
  }

  function renderCandidateJobProgress(item = {}, escapeHtml, formatAuditTime) {
    const text = candidateJobProgressText(item);
    if (!text) return "";
    const job = item.autoIngestJob || {};
    const updatedAt = job.progress?.updatedAt || job.updatedAt || job.completedAt || "";
    const time = updatedAt ? ` · ${formatAuditTime(updatedAt)}` : "";
    return `<p class="radar-ingest-progress">${escapeHtml(`${text}${time}`)}</p>`;
  }

  function candidateJobProgressText(item = {}) {
    const job = item.autoIngestJob || {};
    if (!job.id && !job.jobId) return "";
    return job.displayMode === "company-ingest"
      ? companyIngestJobText(job)
      : simpleJobText(job);
  }

  function companyIngestJobText(job = {}) {
    const progress = job.progress || {};
    const presentation = jobStatusPresentation(job);
    if (job.status === "completed") {
      return ["公司入库", presentation.label, companyIngestTerminalText(job)].filter(Boolean).join(" · ");
    }
    const stage = stageText(progress.stage);
    const message = progress.message || job.error || completedJobText(job) || statusText(job.status);
    return ["公司入库", presentation.label, stage, message].filter(Boolean).join(" · ");
  }

  function companyIngestTerminalText(job = {}) {
    const result = job.result || {};
    if (result.autoApproved === true && result.entryId) return "公司条目已自动发布";
    if (result.draftId) return "草稿已生成并保留，尚未发布";
    if (result.ok === true && !result.entryId) return "处理已完成，但未生成正式条目";
    return job.error || completedJobText(job) || "处理已结束";
  }

  function jobStatusPresentation(job = {}) {
    if (job.displayMode === "company-ingest" && job.status === "completed") {
      const result = job.result || {};
      if (result.autoApproved === true && result.entryId) return { label: "已入库", tone: "success" };
      if (result.draftId) return { label: "草稿已保留", tone: "warning" };
      return { label: "未发布", tone: result.ok === false ? "danger" : "warning" };
    }
    return { label: statusText(job.status), tone: statusTone(job.status) };
  }

  function simpleJobText(job = {}) {
    const progress = job.progress || {};
    const label = jobTypeText(job);
    const message = progress.message || job.error || completedJobText(job) || statusText(job.status);
    return [label, statusText(job.status), message].filter(Boolean).join(" · ");
  }

  function completedJobText(job = {}) {
    if (job.status !== "completed") return "";
    const result = job.result || {};
    return result.entryTitle || result.companyName || "已完成";
  }

  function renderCandidateStatusBadge(item = {}, escapeHtml) {
    const status = String(item.autoIngestStatus || "");
    const base = item.status || "待处理";
    const workflowStage = String(item.workflow?.stage || "");
    let label = base;
    let tone = "idle";
    if (workflowStage === "evidence_pending" && item.workflow?.blockingCode === "source_evidence_exhausted") {
      label = "待新证据";
      tone = "warning";
    } else if (workflowStage === "evidence_pending") {
      label = "待补证据";
      tone = "warning";
    } else if (workflowStage === "draft_recoverable") {
      label = "草稿待修复";
      tone = "warning";
    } else if (workflowStage === "manual_review") {
      label = "待人工核验";
      tone = "warning";
    } else if (workflowStage === "terminal_failed") {
      label = "已停止";
      tone = "danger";
    } else if (status === "running") {
      label = "入库中";
      tone = "running";
    } else if (status === "succeeded") {
      label = "已入库";
      tone = "success";
    } else if (status === "retrying") {
      label = `待入库 ${item.autoIngestAttempts || 0}/10`;
      tone = "warning";
    } else if (status === "failed") {
      label = "失败";
      tone = "danger";
    } else if (status === "suppressed") {
      label = "已删除，禁止重建";
      tone = "danger";
    } else if (isBlockedCandidate(item)) {
      const block = item.autoIngestBlock || {};
      label = block.label || "不可自动入库";
      tone = block.severity === "danger" ? "danger" : block.severity === "idle" ? "idle" : "warning";
    } else if (/已存在|已入库/.test(base)) {
      tone = "success";
    }
    const detail = candidateStatusLabel(item);
    return `<span class="radar-candidate-status ${escapeHtml(tone)}" title="${escapeHtml(detail)}">${escapeHtml(label)}</span>`;
  }

  function shortUrl(value) {
    try {
      const url = new URL(value);
      const path = `${url.pathname}${url.search}`;
      const suffix = path.length > 32 ? `${path.slice(0, 29)}...` : path;
      return `${url.hostname}${suffix}`;
    } catch {
      const text = String(value || "");
      return text.length > 42 ? `${text.slice(0, 39)}...` : text;
    }
  }

  function statusText(status) {
    return {
      queued: "排队中",
      running: "运行中",
      completed: "已完成",
      failed: "失败",
      cancelled: "已取消"
    }[String(status || "")] || String(status || "");
  }

  function statusTone(status) {
    return {
      queued: "running",
      running: "running",
      completed: "success",
      failed: "danger",
      cancelled: "idle"
    }[String(status || "")] || "idle";
  }

  function stageText(stage) {
    return {
      queued: "等待执行",
      prepare: "准备资料",
      "public-enrichment": "公开检索",
      "rag-build": "构建证据",
      "field-update": "生成字段",
      publish: "发布条目",
      completed: "完成",
      failed: "失败"
    }[String(stage || "")] || String(stage || "");
  }

  function jobTypeText(job = {}) {
    const value = String(job.type || job.jobId || job.id || "");
    if (/person[_-]?ceo[_-]?enrichment|person[_-]?enrichment/i.test(value)) return "人物补全";
    if (/material[_-]?vector[_-]?index/i.test(value)) return "向量索引";
    if (/wiki[_-]?lint|lint/i.test(value)) return "质量检查";
    if (/ingest/i.test(value)) return "后台入库";
    return job.type || "后台任务";
  }

  const api = {
    buildRadarCandidateMetrics,
    candidateQueueText,
    filterRadarCandidates,
    renderCandidateTable,
    renderManualEvidenceExecution,
    renderIngestJobs,
    renderRadarCandidateFilters,
    jobStatusPresentation
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  radarCandidateViewGlobal.WikiFinancingRadarCandidateView = api;
}
