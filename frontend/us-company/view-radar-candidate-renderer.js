(function initWikiUsCompanyViewRadarCandidateRenderer(global) {
  const shared = global.WikiUsCompanyViewShared || (typeof require !== "undefined" ? require("./view-shared.js") : {});
  const candidateModel = global.WikiUsCompanyViewRadarCandidateModel || (typeof require !== "undefined" ? require("./view-radar-candidate-model.js") : {});
  const directoryModel = global.WikiUsCompanyViewDirectoryModel || (typeof require !== "undefined" ? require("./view-directory-model.js") : {});
  const candidateDetail = global.WikiUsCompanyViewRadarCandidateDetail || (typeof require !== "undefined" ? require("./view-radar-candidate-detail.js") : {});
  const { formatEvidenceValue, formatShortDate, shortUrl } = shared;
  const { buildCandidateMainStatusBadge, buildDecisionStatusBadge, buildEnrichmentStatusBadge, buildIngestStatusBadge, buildMatchStatusBadge, candidateNextStepText } = candidateModel;
  const { readUsCompanyOpenId } = directoryModel;
  const { renderCandidateDetailBlock } = candidateDetail;
function renderCandidates(candidates, escapeHtml, formatAuditTime, totalCount = candidates.length) {
  if (!totalCount) return `<div class="empty">暂无美国融资候选。点击“发现新公司”开始发现。</div>`;
  if (!candidates.length) return `<div class="empty">当前筛选下暂无候选。</div>`;
  return `
    <div class="company-list-meta">${escapeHtml(`显示第 1-${candidates.length} 个，共 ${totalCount} 个候选`)}</div>
    <div class="source-table-wrap">
      <table class="source-table radar-table">
        <thead>
          <tr>
            <th>Company</th>
            <th>Funding</th>
            <th>Investors</th>
            <th>Source</th>
            <th>Confidence</th>
            <th>Evidence</th>
            <th>Updated</th>
            <th>Action</th>
          </tr>
        </thead>
        <tbody>
          ${candidates.map((item) => `
            <tr>
              <td>${renderCandidateCompanyCell(item, escapeHtml)}</td>
              <td>${escapeHtml([item.fundingDate ? formatShortDate(item.fundingDate) : "", item.fundingRound, item.fundingAmount].filter(Boolean).join(" · ") || "-")}${item.fundingSummaryZh ? `<p>${escapeHtml(item.fundingSummaryZh)}</p>` : ""}</td>
              <td>${escapeHtml(item.investors || "-")}</td>
              <td>${item.sourceUrl ? `<a href="${escapeHtml(item.sourceUrl)}" target="_blank" rel="noreferrer">${escapeHtml(item.discoverySourceLabel || shortUrl(item.sourceUrl))}</a><p>${escapeHtml(item.sourceTitle || "")}</p>` : "-"}</td>
              <td>${escapeHtml(item.confidence !== undefined ? String(item.confidence) : "-")}</td>
              <td>${renderEvidenceSummary(item, escapeHtml)}</td>
              <td>${escapeHtml(item.updatedAt ? formatAuditTime(item.updatedAt) : "-")}</td>
              <td>${renderCandidateActions(item, escapeHtml)}</td>
            </tr>
          `).join("")}
        </tbody>
      </table>
    </div>
  `;
}

function renderCandidateCompanyCell(item = {}, escapeHtml) {
  return `
    <strong>${escapeHtml(item.nameEn || item.companyName || "-")}</strong>
    ${renderCandidateWorkflowCard(item, escapeHtml)}
    ${renderCandidateStatusBadges(item, escapeHtml)}
    ${item.oneLinerZh ? `<p>${escapeHtml(item.oneLinerZh)}</p>` : ""}
    ${item.website ? `<p><a href="${escapeHtml(item.website)}" target="_blank" rel="noreferrer">${escapeHtml(shortUrl(item.website))}</a></p>` : ""}
    ${renderCandidateDetailBlock(item, escapeHtml)}
  `;
}

function renderCandidateWorkflowCard(item = {}, escapeHtml) {
  const ingest = ["queued", "running", "failed", "missing"].includes(String(item.ingestStatus || "")) ? buildIngestStatusBadge(item) : null;
  const primary = item.workflowProjection ? buildCandidateMainStatusBadge(item) : ingest || buildCandidateMainStatusBadge(item);
  const summary = item.enrichmentSummary || {};
  const sourceCount = Number(summary.sourceCount || (Array.isArray(item.sourceUrls) ? item.sourceUrls.length : item.sourceUrl ? 1 : 0)) || 0;
  const strongSources = Number(summary.strongSources || 0) || 0;
  const nextStep = candidateNextStepText(item);
  return `
    <div class="us-radar-workflow-card ${escapeHtml(primary?.tone || "idle")}">
      <span>${escapeHtml(primary?.label || candidateMainStatusText(item.status))}</span>
      <strong>${escapeHtml(nextStep)}</strong>
      <em>${escapeHtml(`${sourceCount} 来源 · ${strongSources} 强来源`)}</em>
    </div>
  `;
}

function renderCandidateStatusBadges(item = {}, escapeHtml) {
  const badges = [
    buildCandidateMainStatusBadge(item),
    buildEnrichmentStatusBadge(item),
    buildIngestStatusBadge(item),
    buildMatchStatusBadge(item),
    buildDecisionStatusBadge(item)
  ].filter(Boolean);
  if (!badges.length) return "";
  return `<div class="us-radar-status-badges">${badges.map((badge) => `
    <span class="radar-candidate-status ${escapeHtml(badge.tone)}" title="${escapeHtml(badge.title || badge.label)}">${escapeHtml(badge.label)}</span>
  `).join("")}</div>`;
}

function renderEvidenceSummary(item = {}, escapeHtml) {
  const summary = item.enrichmentSummary || {};
  const evidence = Array.isArray(item.sourceEvidence) ? item.sourceEvidence : [];
  const evidenceCount = evidence.length || Number(summary.evidenceCount || 0);
  if (!evidenceCount) return "-";
  return `
    <details class="us-radar-evidence-details">
      <summary>${escapeHtml(`${evidenceCount} 条证据`)}</summary>
      <p>${escapeHtml(`${summary.sourceCount || 0} 个来源 · strong ${summary.strongSources || 0}`)}</p>
      ${evidence.slice(0, 8).map((item) => `
        <div class="us-radar-evidence-row">
          <strong>${escapeHtml(item.field || "-")}</strong>
          <span>${escapeHtml(formatEvidenceValue(item.value))}</span>
          ${item.sourceUrl ? `<a href="${escapeHtml(item.sourceUrl)}" target="_blank" rel="noreferrer">${escapeHtml(item.sourceStrength || item.sourceType || "source")}</a>` : `<em>${escapeHtml(item.sourceStrength || item.sourceType || "source")}</em>`}
        </div>
      `).join("")}
    </details>
  `;
}

function renderCandidateActions(item = {}, escapeHtml) {
  if (item.status === "archived_china_company") {
    return `<div class="us-radar-row-actions">
      <button class="ghost-button compact-button" type="button" data-us-radar-action="confirm-china-company" data-us-radar-candidate-id="${escapeHtml(item.id || "")}">确认归档</button>
      <button class="ghost-button compact-button" type="button" data-us-radar-action="restore-china-company" data-us-radar-candidate-id="${escapeHtml(item.id || "")}">恢复候选</button>
    </div>`;
  }
  if (item.status === "entity_review_required" || item.entityReviewStatus === "required") {
    return `<div class="us-radar-row-actions">
      <button class="ghost-button compact-button" type="button" data-us-radar-action="reset-entity-identity" data-us-radar-candidate-id="${escapeHtml(item.id || "")}">重置关联并重评</button>
      <button class="ghost-button compact-button" type="button" data-us-radar-action="archive-candidate" data-us-radar-candidate-id="${escapeHtml(item.id || "")}">忽略</button>
    </div>`;
  }
  const actions = [];
  const companyId = readUsCompanyOpenId(item);
  if (companyId) {
    actions.push(`<button class="ghost-button compact-button" type="button" data-us-company="${escapeHtml(companyId)}" aria-label="打开 US 公司">打开</button>`);
  }
  if (item.matchStatus === "linked_existing_candidate" && item.linkedEntryId && item.status !== "linked_existing") {
    actions.push(`<button class="ghost-button compact-button" type="button" data-us-radar-action="confirm-link-existing" data-us-radar-candidate-id="${escapeHtml(item.id || "")}">确认链接</button>`);
  }
  if (item.status === "auto_publish_ready" && !item.linkedEntryId && item.ingestStatus !== "queued" && item.ingestStatus !== "running") {
    actions.push(`<button class="ghost-button compact-button" type="button" data-us-radar-action="create-ingest-job" data-us-radar-candidate-id="${escapeHtml(item.id || "")}">${item.workflowProjection?.mainState === "ready" || !item.workflowProjection ? "生成条目" : "续跑已保留草稿"}</button>`);
  }
  if (item.ingestStatus === "queued" || item.ingestStatus === "running") {
    actions.push(`<button class="ghost-button compact-button" type="button" data-us-radar-action="reconcile-ingest-jobs" data-us-radar-candidate-id="${escapeHtml(item.id || "")}">刷新入库</button>`);
  }
  if (!companyId && item.status !== "linked_existing") {
    actions.push(renderManualEvidenceForm(item, escapeHtml));
  }
  if (!String(item.status || "").startsWith("archived")) {
    actions.push(`<button class="ghost-button compact-button" type="button" data-us-radar-action="archive-candidate" data-us-radar-candidate-id="${escapeHtml(item.id || "")}">忽略</button>`);
  }
  return `<div class="us-radar-row-actions">${actions.join("")}</div>`;
}

function renderManualEvidenceForm(item = {}, escapeHtml) {
  const attempts = Array.isArray(item.manualEvidenceUrls) ? item.manualEvidenceUrls : [];
  const summary = attempts.length
    ? attempts.slice(-3).map((attempt) => {
      const label = manualEvidenceStatusLabel(attempt);
      return `<span title="${escapeHtml(attempt.evaluationReason || attempt.error || "")}">${escapeHtml(label)}</span>`;
    }).join("")
    : "";
  return `
    <details class="radar-evidence-url-form us-radar-evidence-form">
      <summary>补来源</summary>
      <textarea rows="2" data-us-radar-evidence-urls="${escapeHtml(item.id || "")}" placeholder="每行一个公开网页 URL"></textarea>
      <button class="ghost-button compact-button" type="button" data-us-radar-action="submit-evidence-urls" data-us-radar-candidate-id="${escapeHtml(item.id || "")}">抓取并重评</button>
      ${summary ? `<div class="us-radar-manual-source-status">${summary}</div>` : ""}
    </details>
  `;
}

function manualEvidenceStatusLabel(item = {}) {
  const host = shortUrl(item.url || "") || "来源";
  if (item.status === "failed") return `${host}：抓取失败`;
  if (item.evaluationStatus === "supporting") return `${host}：已采用`;
  if (item.evaluationStatus === "rejected") return `${host}：未采用`;
  return `${host}：待评估`;
}

  const api = { manualEvidenceStatusLabel, renderCandidates, renderCandidateActions, renderCandidateCompanyCell, renderCandidateStatusBadges, renderCandidateWorkflowCard, renderEvidenceSummary, renderManualEvidenceForm };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiUsCompanyViewRadarCandidateRenderer = api;
})(typeof window !== "undefined" ? window : globalThis);
