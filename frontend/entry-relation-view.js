(function initWikiEntryRelationView(global) {
  const iconApi = global.WikiContentTypeIcon || (typeof require !== "undefined" ? require("./content-type-icon.js") : {});

  function create({
    escapeHtml = (value) => String(value || "")
  } = {}) {
    function render(entry, { status = "idle", payload = null, error = null, groups = [] } = {}) {
      if (!entry?.id) return "";
      if (status === "loading" || status === "idle") return loadingShell(entry);
      if (status === "error") return shell(entry, `关联内容加载失败：${error?.message || "未知错误"}`, "error");
      if (!payload?.total || !groups.length) return "";
      const displayTotal = groups.reduce((total, group) => total + group.items.length, 0);
      return `
        <section class="wiki-section entry-relation-section" id="entry-relations" data-entry-id="${escapeHtml(entry.id)}">
          <div class="section-title-row">
            <h3>关联内容</h3>
            <span class="count-pill">${escapeHtml(String(displayTotal))}</span>
          </div>
          <div class="entry-relation-groups">
            ${groups.map((group) => renderGroup(group, entry)).join("")}
          </div>
        </section>
      `;
    }

    function renderGroup(group, entry) {
      const showHeading = group.key !== "incoming";
      const total = Number.isFinite(Number(group.total)) ? Number(group.total) : group.items.length;
      return `
        <div class="entry-relation-group">
          ${showHeading ? `<div class="section-subhead"><strong>${escapeHtml(group.title)}</strong><span>${escapeHtml(String(total))} 条</span></div>` : ""}
          <div class="company-similarity-list">
            ${group.items.map((item) => renderItem(item, entry)).join("")}
          </div>
        </div>
      `;
    }

    function renderItem(item) {
      const target = item.target || {};
      const relationLabel = item.role ? `${item.label}（${item.role}）` : item.label;
      const entryAction = target.refType === "wiki_entry" && target.refId
        ? ` data-entry="${escapeHtml(target.refId)}" data-entry-title="${escapeHtml(target.label)}"`
        : target.refType === "us_company" && target.refId
          ? ` data-us-company="${escapeHtml(target.refId)}" data-us-company-title="${escapeHtml(target.label)}"`
          : "";
      const tag = entryAction ? "button" : "div";
      return `
        <div class="entry-relation-item-wrap">
          <${tag} class="company-similarity-item${entryAction ? "" : " entry-relation-item-static"}"${entryAction}${entryAction ? ' type="button"' : ""} title="${escapeHtml(relationLabel)}"${entryAction ? ` aria-label="打开${escapeHtml(target.label)}，关系：${escapeHtml(relationLabel)}"` : ""}>
            ${iconApi.renderContentTypeIcon?.(target.type) || ""}
            <strong>${escapeHtml(target.label)}</strong>
          </${tag}>
          ${item.conflictCount > 0 || item.reviewStatus === "conflicted" ? '<span class="entry-relation-conflict">证据存在冲突</span>' : ""}
          ${renderExplanation(item)}
        </div>
      `;
    }

    function renderExplanation(item) {
      const evidence = Array.isArray(item.evidence) ? item.evidence.filter((value) => value.quote || value.url) : [];
      if (!evidence.length && !item.reason) return "";
      return `
        <details class="entry-relation-explanation">
          <summary>依据</summary>
          ${item.reason ? `<p>${escapeHtml(item.reason)}</p>` : ""}
          ${evidence.slice(0, 4).map((value) => `<p>${escapeHtml(value.quote || value.url || "")}</p>`).join("")}
        </details>
      `;
    }

    function shell(entry, message, tone = "") {
      return `
        <section class="wiki-section entry-relation-section" id="entry-relations" data-entry-id="${escapeHtml(entry?.id || "")}">
          <h3>关联内容</h3>
          <p class="muted${tone ? ` ${tone}` : ""}">${escapeHtml(message)}</p>
        </section>
      `;
    }

    function loadingShell(entry, id = "entry-relations") {
      return `<section class="entry-relation-section" id="${id}" data-entry-id="${escapeHtml(entry?.id || "")}" aria-busy="true" hidden></section>`;
    }

    function renderRecommendations(entry, {
      status = "idle",
      payload = null,
      error = null,
      group = null
    } = {}) {
      if (!entry?.id) return "";
      if (status === "error") return shell(entry, `推荐阅读加载失败：${error?.message || "未知错误"}`, "error")
        .replaceAll("entry-relations", "entry-recommendations");
      if (status === "loading" || status === "idle") {
        return entry.type === "公司" ? loadingShell(entry, "entry-recommendations") : "";
      }
      if (!group?.items?.length) return "";
      return `
        <section class="wiki-section entry-relation-section" id="entry-recommendations" data-entry-id="${escapeHtml(entry.id)}">
          <div class="section-title-row">
            <h3>推荐阅读</h3>
            <span class="count-pill">${escapeHtml(String(group.items.length))}</span>
          </div>
          <div class="entry-relation-groups">${renderGroup(group, entry)}</div>
          ${payload?.freshness === "stale" ? '<p class="muted">正在后台更新推荐</p>' : ""}
        </section>
      `;
    }

    return { render, renderRecommendations };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiEntryRelationView = api;
})(typeof window !== "undefined" ? window : globalThis);
