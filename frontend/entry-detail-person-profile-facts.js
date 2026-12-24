(function initWikiEntryDetailPersonProfileFacts(global) {
  const linksFactory = global.WikiEntryDetailPersonProfileLinks || (typeof require !== "undefined" ? require("./entry-detail-person-profile-links.js") : {});
  const historyFactory = global.WikiEntryDetailPersonProfileHistory || (typeof require !== "undefined" ? require("./entry-detail-person-profile-history.js") : {});
  function create(deps = {}) {
    const { escapeHtml, getState = () => ({}) } = deps;
    const links = deps.links || linksFactory.create?.(deps);
    const history = deps.history || historyFactory.create?.({ ...deps, links });
    const { extractPersonLinksFromText, normalizePersonFactText } = links;
    const { formatPersonFactLine } = history;
  function getDisplayPersonIndustryCategories(categories = []) {
    if (!Array.isArray(categories)) return [];
    const seen = new Set();
    const result = [];
    for (const item of categories) {
      const level1 = String(item?.level1 || "").trim();
      const level2 = String(item?.level2 || "").trim();
      if (!isDisplayPersonCategoryLabel(level1) || !isDisplayPersonCategoryLabel(level2)) continue;
      const key = `${level1}/${level2}`;
      if (seen.has(key)) continue;
      seen.add(key);
      result.push({ level1, level2 });
    }
    return result;
  }

  function isDisplayPersonCategoryLabel(value = "") {
    const text = String(value || "").trim();
    if (!text || text.length > 24) return false;
    if (/^(其他|未明确领域|一级类目|二级类目|所属行业|行业|投资领域)$/.test(text)) return false;
    if (/https?:\/\/|www\.|公司名称|成立时间|总部地址|CEO|CTO|经营进展|主营业务|核心团队|下一步|融资|产品|客户|市场|。|，|；/.test(text)) return false;
    return true;
  }

  function getPersonFacts(entry = {}, { status = "" } = {}) {
    return (Array.isArray(entry.personFacts) ? entry.personFacts : [])
      .filter((fact) => !status || fact.status === status);
  }

  function getPersonFactSectionText(entry = {}, factType = "") {
    const rows = getPersonFacts(entry, { status: "accepted" })
      .filter((fact) => fact.factType === factType)
      .map(formatPersonFactLine)
      .filter(Boolean);
    return rows.join("\n");
  }

  function getDisplayPersonFacts(entry = {}, factType = "") {
    const rows = [];
    const seen = new Set();
    for (const fact of getPersonFacts(entry, { status: "accepted" }).filter((item) => item.factType === factType)) {
      const value = fact.normalizedValue || fact.value || {};
      const label = factType === "opinion"
        ? (value.claim || value.summary || "")
        : factType === "external_link"
          ? (value.label || value.title || value.sourceName || value.url || "")
          : (value.title || value.summary || "");
      if (!label) continue;
      const url = String(value.url || "").trim();
      const key = url ? `url:${url.replace(/[#?].*$/, "")}` : `text:${normalizePersonFactText(label)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push({ label, url, sourceName: value.sourceName || "", publishedAt: value.publishedAt || "", sourceType: value.sourceType || "" });
    }
    return rows;
  }

  function getMergedPersonPublicLinks(entry = {}, { projectText = "", publicLinkText = "" } = {}) {
    const links = [
      ...getDisplayPersonFacts(entry, "external_link"),
      ...extractPersonLinksFromText(projectText),
      ...extractPersonLinksFromText(publicLinkText)
    ];
    const seen = new Set();
    return links.filter((link) => {
      const url = String(link.url || "").trim();
      if (!url) return false;
      const key = url.replace(/[#?].*$/, "");
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  function renderPersonEvidenceSummary(entry = {}) {
    const evidence = dedupePersonEvidenceForDisplay(Array.isArray(entry.evidence) ? entry.evidence : []);
    if (!evidence.length) return "";
    const grouped = evidence.slice(0, 6).map((item) => renderPersonEvidenceChip(item)).join("");
    return `
      <div class="person-evidence-summary">
        <strong>来源证据</strong>
        <div>${grouped}${evidence.length > 6 ? `<span class="person-evidence-more">+${evidence.length - 6}</span>` : ""}</div>
      </div>
    `;
  }

  function dedupePersonEvidenceForDisplay(evidence = []) {
    const byKey = new Map();
    for (const item of evidence) {
      const key = personEvidenceDisplayKey(item);
      if (!key) continue;
      const current = byKey.get(key);
      if (!current || String(item?.excerpt || "").length > String(current?.excerpt || "").length) byKey.set(key, item);
    }
    return Array.from(byKey.values());
  }

  function personEvidenceDisplayKey(evidence = {}) {
    if (evidence.sourceType === "internal") {
      const entryId = resolveInternalEvidenceEntryId(evidence);
      return `internal:${entryId || evidence.sourceName || evidence.title || ""}`;
    }
    const url = String(evidence.url || evidence.href || "").trim().replace(/[#?].*$/, "");
    if (url) return `url:${url}`;
    return [evidence.sourceType || "source", evidence.sourceName || "", evidence.title || ""].join(":").trim();
  }

  function renderPersonEvidenceChip(evidence = {}) {
    const label = `${personSourceTypeLabel(evidence.sourceType)} · ${evidence.sourceName || "来源"}`;
    const title = evidence.title || evidence.sourceName || "来源";
    const entryId = resolveInternalEvidenceEntryId(evidence);
    if (entryId) {
      return `<button class="person-evidence-chip person-company-evidence-chip" type="button" data-entry="${escapeHtml(entryId)}" title="${escapeHtml(title)}">${renderCompanyGlyph()}<span class="person-evidence-chip-label">${escapeHtml(label)}</span></button>`;
    }
    return `<span title="${escapeHtml(title)}">${escapeHtml(label)}</span>`;
  }

  function renderCompanyGlyph() {
    return `<span class="company-inline-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M3 21h18"/><path d="M5 21V7l8-4v18"/><path d="M19 21V11l-6-3"/><path d="M9 9h.01M9 13h.01M9 17h.01M15 13h.01M15 17h.01"/></svg></span>`;
  }

  function resolveInternalEvidenceEntryId(evidence = {}) {
    if (evidence.sourceType !== "internal") return "";
    const directId = evidence.meta?.entryId || evidence.sourceEntryId || evidence.entryId || "";
    if (directId) return String(directId);
    const sourceName = String(evidence.sourceName || "").replace(/^公司条目[:：]\s*/, "").trim();
    if (!sourceName) return "";
    const entries = Array.isArray(getState()?.entries) ? getState().entries : [];
    const match = entries.find((item) => item?.type === "公司" && String(item.title || "").trim() === sourceName);
    return match?.id || "";
  }

  function renderPersonPendingFacts(entry = {}) {
    const pending = getPersonFacts(entry, { status: "pending" });
    if (!pending.length) return "";
    return `
      <div class="person-pending-facts">
        <div class="section-subhead"><strong>待审核事实</strong><span>${pending.length} 条</span></div>
        ${pending.slice(0, 12).map((fact) => `
          <article class="person-pending-fact">
            <div>
              <strong>${escapeHtml(personFactTypeLabel(fact.factType))}</strong>
              <p>${escapeHtml(formatPersonFactLine(fact) || "待确认事实")}</p>
            </div>
            <div class="person-pending-actions">
              <button class="ghost-button compact-button" type="button" data-accept-person-fact="${escapeHtml(fact.id)}" data-person-entry="${escapeHtml(entry.id)}">接受</button>
              <button class="ghost-button compact-button" type="button" data-reject-person-fact="${escapeHtml(fact.id)}" data-person-entry="${escapeHtml(entry.id)}">忽略</button>
            </div>
          </article>
        `).join("")}
      </div>
    `;
  }

  function personFactTypeLabel(type) {
    return ({
      profile: "人物简介",
      current_role: "当前身份",
      work_experience: "工作经历",
      education: "教育经历",
      news: "相关新闻",
      opinion: "发表观点",
      external_link: "外部链接",
      risk: "风险与争议"
    })[type] || "事实";
  }

  function personSourceTypeLabel(type) {
    return ({
      internal: "内部",
      official: "官方",
      career_profile: "履历",
      database: "数据库",
      media: "媒体",
      social: "社交",
      academic: "学术",
      regulatory: "监管",
      manual: "人工"
    })[type] || "来源";
  }

    return { dedupePersonEvidenceForDisplay, getDisplayPersonFacts, getDisplayPersonIndustryCategories, getMergedPersonPublicLinks, getPersonFacts, getPersonFactSectionText, personFactTypeLabel, personSourceTypeLabel, renderCompanyGlyph, renderPersonEvidenceSummary, renderPersonPendingFacts };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiEntryDetailPersonProfileFacts = api;
})(typeof window !== "undefined" ? window : globalThis);
