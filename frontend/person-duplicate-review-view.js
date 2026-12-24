(function initWikiPersonDuplicateReviewView(global) {
  function render({ review = {}, escapeHtml = (value) => String(value || "") } = {}) {
    const rows = buildComparisonRows(review);
    const reason = review.reviewReason || review.decision?.reason || "系统无法自动判断这两条档案是否属于同一人。";
    return `
      <div class="person-review-task">
        <div class="person-review-task-head">
          <small>人物去重 · 只需处理 1 项</small>
          <h3>这两条人物档案是否属于同一人？</h3>
          <p>${escapeHtml(reason)}</p>
        </div>
        <div class="person-review-comparison" role="table" aria-label="人物档案差异">
          <div class="person-review-comparison-row person-review-comparison-head" role="row">
            <span role="columnheader">需要确认的字段</span>
            <strong role="columnheader">候选 A</strong>
            <strong role="columnheader">候选 B</strong>
          </div>
          ${rows.map((row) => `
            <div class="person-review-comparison-row" role="row">
              <span role="rowheader">${escapeHtml(row.label)}</span>
              <strong role="cell">${escapeHtml(row.left || "未记录")}</strong>
              <strong role="cell">${escapeHtml(row.right || "未记录")}</strong>
            </div>
          `).join("")}
        </div>
        <div class="draft-actions person-review-actions">
          <button class="primary-button" type="button" data-approve-person-duplicate-review="${escapeHtml(review.id)}">是，同一人并合并</button>
          <button class="ghost-button" type="button" data-reject-person-duplicate-review="${escapeHtml(review.id)}">否，保持分开</button>
        </div>
      </div>
    `;
  }

  function buildComparisonRows(review = {}) {
    const left = review.left || {};
    const right = review.right || {};
    const candidates = [
      comparisonRow("姓名", left.title || left.name, right.title || right.name),
      comparisonRow("关联公司", joinValues(left.companies), joinValues(right.companies)),
      comparisonRow("当前身份", left.role, right.role)
    ].filter(Boolean);
    if (candidates.length) return candidates;
    return [comparisonRow("简要说明", compactText(left.summary), compactText(right.summary), { includeEqual: true })]
      .filter(Boolean);
  }

  function comparisonRow(label, left, right, { includeEqual = false } = {}) {
    const normalizedLeft = String(left || "").trim();
    const normalizedRight = String(right || "").trim();
    if (!normalizedLeft && !normalizedRight) return null;
    if (!includeEqual && normalizeValue(normalizedLeft) === normalizeValue(normalizedRight)) return null;
    return { label, left: normalizedLeft, right: normalizedRight };
  }

  function joinValues(value) {
    return Array.isArray(value) ? value.map((item) => String(item || "").trim()).filter(Boolean).join("、") : "";
  }

  function compactText(value) {
    const text = String(value || "").replace(/\s+/g, " ").trim();
    return text.length > 160 ? `${text.slice(0, 157)}...` : text;
  }

  function normalizeValue(value) {
    return String(value || "").replace(/\s+/g, "").toLowerCase();
  }

  const api = { buildComparisonRows, render };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiPersonDuplicateReviewView = api;
})(typeof window !== "undefined" ? window : globalThis);
