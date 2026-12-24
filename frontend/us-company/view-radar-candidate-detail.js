(function initWikiUsCompanyViewRadarCandidateDetail(global) {
  const shared = global.WikiUsCompanyViewShared || (typeof require !== "undefined" ? require("./view-shared.js") : {});
  const candidateModel = global.WikiUsCompanyViewRadarCandidateModel || (typeof require !== "undefined" ? require("./view-radar-candidate-model.js") : {});
  const { formatEvidenceValue, formatShortDate, shortUrl } = shared;
  const { buildCandidateIngestPreviewText, decisionText } = candidateModel;
function renderCandidateDetailBlock(item = {}, escapeHtml) {
  const hasDetails = Boolean(
    item.oneLinerEn
    || item.descriptionZh
    || item.headquartersText
    || (Array.isArray(item.founders) && item.founders.length)
    || (Array.isArray(item.fundingEvents) && item.fundingEvents.length)
    || (Array.isArray(item.sourceExcerpts) && item.sourceExcerpts.length)
    || (Array.isArray(item.sourceClassifications) && item.sourceClassifications.length)
    || (Array.isArray(item.fieldConfidence) && item.fieldConfidence.length)
    || (Array.isArray(item.matchCandidates) && item.matchCandidates.length)
    || (Array.isArray(item.decisions) && item.decisions.length)
    || item.entityIdentityConflict
    || item.automationDecision
    || item.ingestJobId
    || item.status === "auto_publish_ready"
  );
  if (!hasDetails) return "";
  return `
    <details class="us-radar-candidate-details">
      <summary>候选详情</summary>
      ${item.ingestStatus ? `<p><a href="/api/us-company/radar/draft?id=${encodeURIComponent(item.id)}" target="_blank" rel="noopener">查看生成草稿与进度</a></p>` : ""}
      <div class="us-radar-detail-grid">
        ${renderDetailField("英文简介", item.oneLinerEn, escapeHtml)}
        ${renderDetailField("中文描述", item.descriptionZh, escapeHtml)}
        ${renderDetailField("总部", item.headquartersText, escapeHtml)}
        ${renderDetailField("创始人", Array.isArray(item.founders) ? item.founders.join("、") : "", escapeHtml)}
        ${renderDetailField("入库任务", item.ingestJobId, escapeHtml)}
      </div>
      ${renderFundingEventsDetail(item.fundingEvents, escapeHtml)}
      ${renderSourceStrategyDetail(item.sourceCrawlSummary, item.sourceClassifications, escapeHtml)}
      ${renderSourceExcerptsDetail(item.sourceExcerpts, escapeHtml)}
      ${renderFieldConfidenceDetail(item.fieldConfidence, escapeHtml)}
      ${renderAutomationDecisionDetail(item.automationDecision, escapeHtml)}
      ${renderEntityIdentityConflictDetail(item, escapeHtml)}
      ${renderMatchCandidateDetails(item.matchCandidates, escapeHtml)}
      ${renderDecisionHistory(item.decisions, escapeHtml)}
      ${renderIngestMaterialPreview(item, escapeHtml)}
    </details>
  `;
}

function renderEntityIdentityConflictDetail(item = {}, escapeHtml) {
  const conflict = item.entityIdentityConflict;
  if (!conflict || typeof conflict !== "object") return "";
  const references = Array.isArray(conflict.references)
    ? conflict.references.map((reference) => `${reference.field}: ${reference.id}`).join(" · ")
    : "";
  return `
    <div class="us-radar-detail-section">
      <strong>实体核验阻断</strong>
      <p>${escapeHtml(item.entityReviewReason || conflict.message || "候选关联信息存在冲突")}</p>
      ${references ? `<p>${escapeHtml(references)}</p>` : ""}
    </div>
  `;
}

function renderDetailField(label, value, escapeHtml) {
  if (!value) return "";
  return `<div><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`;
}

function renderFundingEventsDetail(events = [], escapeHtml) {
  const list = Array.isArray(events) ? events.slice(0, 5) : [];
  if (!list.length) return "";
  return `
    <div class="us-radar-detail-section">
      <strong>融资事件</strong>
      ${list.map((event) => `
        <p>${escapeHtml([
          event.date ? formatShortDate(event.date) : "",
          event.round,
          event.amount,
          event.investors ? `投资方：${event.investors}` : "",
          event.confidence ? `置信：${event.confidence}` : ""
        ].filter(Boolean).join(" · "))}</p>
        ${event.sourceUrl ? `<p><a href="${escapeHtml(event.sourceUrl)}" target="_blank" rel="noreferrer">${escapeHtml(event.sourceTitle || shortUrl(event.sourceUrl))}</a></p>` : ""}
      `).join("")}
    </div>
  `;
}

function renderSourceStrategyDetail(summary = {}, classifications = [], escapeHtml) {
  const list = Array.isArray(classifications) ? classifications.slice(0, 6) : [];
  if (!list.length) return "";
  const byType = summary?.byType && typeof summary.byType === "object" ? summary.byType : {};
  const typeSummary = Object.entries(byType)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([type, count]) => `${type} ${count}`)
    .join(" · ");
  return `
    <div class="us-radar-detail-section">
      <strong>来源策略</strong>
      <p>${escapeHtml([
        `可用 ${summary?.usable ?? list.filter((item) => !item.blocked).length}`,
        `blocked ${summary?.blocked ?? list.filter((item) => item.blocked).length}`,
        `API ${summary?.apiRequired ?? list.filter((item) => item.sourceType === "api_required").length}`,
        `strong ${summary?.strong ?? list.filter((item) => item.sourceStrength === "strong" && !item.blocked).length}`
      ].join(" · "))}</p>
      ${typeSummary ? `<p>${escapeHtml(typeSummary)}</p>` : ""}
      <div class="us-radar-source-classifications">
        ${list.map((item) => `
          <div class="${item.blocked ? "blocked" : ""}">
            <span>${escapeHtml([item.sourceType, item.sourceStrength, item.blocked ? "blocked" : ""].filter(Boolean).join(" · "))}</span>
            ${item.url ? `<a href="${escapeHtml(item.url)}" target="_blank" rel="noreferrer">${escapeHtml(item.title || shortUrl(item.url))}</a>` : `<strong>${escapeHtml(item.title || "-")}</strong>`}
          </div>
        `).join("")}
      </div>
    </div>
  `;
}

function renderSourceExcerptsDetail(excerpts = [], escapeHtml) {
  const list = Array.isArray(excerpts) ? excerpts.slice(0, 4) : [];
  if (!list.length) return "";
  return `
    <div class="us-radar-detail-section">
      <strong>英文来源摘录</strong>
      ${list.map((item) => `
        <blockquote class="us-radar-source-excerpt">
          <p>${escapeHtml(item.excerpt || "")}</p>
          <footer>
            ${item.sourceUrl ? `<a href="${escapeHtml(item.sourceUrl)}" target="_blank" rel="noreferrer">${escapeHtml(item.sourceTitle || shortUrl(item.sourceUrl))}</a>` : escapeHtml(item.sourceTitle || item.sourceType || "source")}
            <span>${escapeHtml([item.sourceType, item.sourceStrength, Array.isArray(item.evidenceFields) && item.evidenceFields.length ? `字段：${item.evidenceFields.join("、")}` : ""].filter(Boolean).join(" · "))}</span>
          </footer>
        </blockquote>
      `).join("")}
    </div>
  `;
}

function renderFieldConfidenceDetail(fields = [], escapeHtml) {
  const list = Array.isArray(fields) ? fields.slice(0, 12) : [];
  if (!list.length) return "";
  return `
    <div class="us-radar-detail-section">
      <strong>字段置信度</strong>
      <div class="us-radar-field-confidence">
        ${list.map((item) => `
          <div>
            <span>${escapeHtml(item.label || item.field || "-")}</span>
            <strong>${escapeHtml(formatEvidenceValue(item.value))}</strong>
            <em>${escapeHtml([item.confidence, item.evidenceCount ? `${item.evidenceCount} 条证据` : "", item.sourceStrength].filter(Boolean).join(" · ") || "未标注")}</em>
            ${item.sourceUrl ? `<a href="${escapeHtml(item.sourceUrl)}" target="_blank" rel="noreferrer">${escapeHtml(shortUrl(item.sourceUrl))}</a>` : ""}
          </div>
        `).join("")}
      </div>
    </div>
  `;
}

function renderAutomationDecisionDetail(decision = null, escapeHtml) {
  if (!decision || typeof decision !== "object") return "";
  const missing = Array.isArray(decision.missing) && decision.missing.length
    ? `<p>${escapeHtml(`缺口：${decision.missing.join("、")}`)}</p>`
    : "";
  const stats = [
    decision.confidence !== undefined ? `置信度 ${decision.confidence}` : "",
    decision.sourceCount !== undefined ? `来源 ${decision.sourceCount}` : "",
    decision.strongSources !== undefined ? `强来源 ${decision.strongSources}` : "",
    decision.fundingFields !== undefined ? `融资字段 ${decision.fundingFields}` : ""
  ].filter(Boolean).join(" · ");
  return `
    <div class="us-radar-detail-section">
      <strong>自动化决策</strong>
      <p>${escapeHtml(decisionText(decision))}</p>
      ${stats ? `<p>${escapeHtml(stats)}</p>` : ""}
      ${missing}
    </div>
  `;
}

function renderMatchCandidateDetails(matches = [], escapeHtml) {
  const list = Array.isArray(matches) ? matches.slice(0, 3) : [];
  if (!list.length) return "";
  return `
    <div class="us-radar-detail-section">
      <strong>已有公司匹配</strong>
      ${list.map((match) => `<p>${escapeHtml([match.entryTitle || match.entryId || "-", match.score ? `score ${match.score}` : "", match.reason || ""].filter(Boolean).join(" · "))}</p>`).join("")}
    </div>
  `;
}

function renderDecisionHistory(decisions = [], escapeHtml) {
  const list = Array.isArray(decisions)
    ? decisions.filter((decision) => decision && typeof decision === "object").slice(0, 3)
    : [];
  if (!list.length) return "";
  return `
    <div class="us-radar-detail-section">
      <strong>近期决策记录</strong>
      ${list.map((decision) => `<p>${escapeHtml([
        decision.evaluatedAt ? formatShortDate(decision.evaluatedAt) : "",
        decisionText(decision),
        decision.confidence !== undefined ? `置信度 ${decision.confidence}` : "",
        Array.isArray(decision.missing) && decision.missing.length ? `缺口：${decision.missing.join("、")}` : ""
      ].filter(Boolean).join(" · "))}</p>`).join("")}
    </div>
  `;
}

function renderIngestMaterialPreview(item = {}, escapeHtml) {
  if (item.linkedEntryId || item.status === "linked_existing") return "";
  const text = buildCandidateIngestPreviewText(item);
  if (!text) return "";
  return `
    <div class="us-radar-detail-section">
      <strong>入库材料预览</strong>
      <pre class="us-radar-ingest-preview">${escapeHtml(text)}</pre>
    </div>
  `;
}

  const api = { renderCandidateDetailBlock };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiUsCompanyViewRadarCandidateDetail = api;
})(typeof window !== "undefined" ? window : globalThis);
