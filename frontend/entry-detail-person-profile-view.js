(function initWikiEntryDetailPersonProfileView(global) {
  const linksFactory = global.WikiEntryDetailPersonProfileLinks || (typeof require !== "undefined" ? require("./entry-detail-person-profile-links.js") : {});
  const historyFactory = global.WikiEntryDetailPersonProfileHistory || (typeof require !== "undefined" ? require("./entry-detail-person-profile-history.js") : {});
  const factsFactory = global.WikiEntryDetailPersonProfileFacts || (typeof require !== "undefined" ? require("./entry-detail-person-profile-facts.js") : {});
  function create(deps = {}) {
    const { escapeHtml } = deps;
    const links = deps.links || linksFactory.create?.(deps);
    const history = deps.history || historyFactory.create?.({ ...deps, links });
    const facts = deps.facts || factsFactory.create?.({ ...deps, links, history });
    const { hasNonLinkPersonText, hasRenderablePersonText, mergeLegacyPersonInsightText, renderPersonFactList, renderPersonProfileText, renderPersonPublicLinks, stripPersonLinkLinesText } = links;
    const { buildSeededWorkExperience, getStructuredPersonHistoryRows, localizePersonHistoryText, renderPersonHistoryPanel } = history;
    const { getDisplayPersonFacts, getDisplayPersonIndustryCategories, getMergedPersonPublicLinks, getPersonFacts, renderCompanyGlyph, renderPersonEvidenceSummary, renderPersonPendingFacts } = facts;
  function renderSeededPersonProfile(entry = {}) {
    const profile = entry.personProfile || {};
    const companies = Array.isArray(profile.currentCompanies) ? profile.currentCompanies : [];
    const categories = getDisplayPersonIndustryCategories(profile.industryCategories);
    const relations = Array.isArray(profile.companyRelations) ? profile.companyRelations : [];
    const newsFacts = getDisplayPersonFacts(entry, "news");
    const projectText = entry.sections?.["创业/项目经历"] || "待补充";
    const insightText = entry.sections?.观点与成果 || mergeLegacyPersonInsightText(entry.sections?.发表观点, entry.sections?.研究与成果);
    const publicLinkText = entry.sections?.公开链接 || entry.sections?.外部链接 || "待补充";
    const sourceNoteText = entry.sections?.来源备注 || "待补充";
    const workRows = getStructuredPersonHistoryRows(entry, "work_experience", entry.sections?.工作经历 || buildSeededWorkExperience(entry));
    const educationRows = getStructuredPersonHistoryRows(entry, "education", entry.sections?.教育经历 || "待补充");
    const acceptedCount = getPersonFacts(entry, { status: "accepted" }).length;
    const pendingCount = getPersonFacts(entry, { status: "pending" }).length;
    const publicLinks = getMergedPersonPublicLinks(entry, { projectText, publicLinkText });
    const displayNewsFacts = newsFacts.filter((fact) => !fact.url);
    const projectBody = stripPersonLinkLinesText(projectText);
    const insightBody = String(insightText || "").trim();
    return `
      <section class="wiki-section person-profile-section" id="entry-person-profile">
        <div class="person-profile-head">
          <div class="person-avatar" aria-hidden="true">${escapeHtml(String(entry.title || "人").slice(0, 1))}</div>
          <div>
            <h3>${escapeHtml(entry.title || "人物")}</h3>
            <p>${escapeHtml(localizePersonHistoryText(profile.currentTitle || "CEO"))}${companies.length ? ` · ${escapeHtml(companies.join("、"))}` : ""}</p>
            <div class="person-profile-tags">
              <span>${entry.personProfile?.dataStatus === "seeded" ? "CEO 种子" : "人物档案"}</span>
              <span>${escapeHtml(profile.dataStatus || entry.status || "seeded")}</span>
              <span>事实 ${acceptedCount}</span>
              ${pendingCount ? `<span>待审核 ${pendingCount}</span>` : ""}
              ${categories.slice(0, 3).map((item) => `<span>${escapeHtml(item.level1)} / ${escapeHtml(item.level2)}</span>`).join("")}
            </div>
          </div>
        </div>
        <div class="person-profile-grid">
          <div class="person-profile-panel">
            <strong>当前身份</strong>
            <p>${escapeHtml(entry.summary || `${entry.title || "该人物"}现任${companies.join("、") || "关联公司"} CEO。`)}</p>
          </div>
          <div class="person-profile-panel">
            <strong>关联公司</strong>
            <div class="person-relation-list">
              ${relations.length ? relations.map((relation) => `
                ${renderPersonCompanyRelationChip(relation)}
              `).join("") : `<span class="person-company-relation-chip">${renderCompanyGlyph()}<span>${escapeHtml(companies.join("、") || "待补充")}</span></span>`}
            </div>
          </div>
        </div>
        <div class="person-history-grid">
          ${renderPersonHistoryPanel("工作经历", workRows)}
          ${renderPersonHistoryPanel("教育经历", educationRows)}
        </div>
        ${renderPersonOptionalPanels([
          { title: "新闻", show: displayNewsFacts.length || hasNonLinkPersonText(entry.sections?.相关新闻), body: renderPersonFactList(displayNewsFacts, stripPersonLinkLinesText(entry.sections?.相关新闻 || "")) },
          { title: "观点与成果", show: hasRenderablePersonText(insightBody), body: renderPersonProfileText(insightBody) }
        ])}
        ${renderPersonOptionalPanels([
          { title: "创业/项目经历", show: hasNonLinkPersonText(projectBody), body: renderPersonProfileText(projectBody) }
        ])}
        ${renderPersonEvidenceSummary(entry)}
        <div class="person-profile-grid">
          <div class="person-profile-panel">
            <strong>公开链接</strong>
            ${renderPersonPublicLinks(publicLinks, publicLinkText)}
          </div>
          <div class="person-profile-panel">
            <strong>来源备注</strong>
            ${renderPersonProfileText(sourceNoteText)}
          </div>
        </div>
        ${renderPersonPendingFacts(entry)}
      </section>
    `;
  }

  function renderPersonCompanyRelationChip(relation = {}) {
    const companyName = relation.companyName || "关联公司";
    const role = localizePersonHistoryText(relation.role || "CEO");
    const label = `${companyName} · ${role}`;
    const entryId = relation.companyEntryId || relation.companyId || "";
    if (entryId) {
      return `<button class="person-company-relation-chip" type="button" data-entry="${escapeHtml(entryId)}" title="打开${escapeHtml(companyName)}公司条目">${renderCompanyGlyph()}<span>${escapeHtml(label)}</span></button>`;
    }
    return `<span class="person-company-relation-chip">${renderCompanyGlyph()}<span>${escapeHtml(label)}</span></span>`;
  }

  function renderPersonOptionalPanels(items = []) {
    const visible = (items || []).filter((item) => item.show);
    if (!visible.length) return "";
    return `<div class="person-profile-grid">${visible.map((item) => `
      <div class="person-profile-panel">
        <strong>${escapeHtml(item.title || "")}</strong>
        ${item.body || `<p>待补充</p>`}
      </div>
    `).join("")}</div>`;
  }

  function renderPersonGlyph() {
    return `<span class="person-inline-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M20 21a8 8 0 0 0-16 0"/><circle cx="12" cy="7" r="4"/></svg></span>`;
  }

    return { localizePersonHistoryText, renderPersonGlyph, renderSeededPersonProfile };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiEntryDetailPersonProfileView = api;
})(typeof window !== "undefined" ? window : globalThis);
