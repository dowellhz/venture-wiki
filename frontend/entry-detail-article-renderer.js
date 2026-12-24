(function initWikiEntryDetailArticleRenderer(global) {
  const entryModelFactory = global.WikiEntryDetailEntryModel || (typeof require !== "undefined" ? require("./entry-detail-entry-model.js") : {});
  const topActionsFactory = global.WikiEntryDetailTopActionsView || (typeof require !== "undefined" ? require("./entry-detail-top-actions-view.js") : {});
  const companyDetailSectionGroupView = global.WikiCompanyDetailSectionGroupView || (typeof require !== "undefined" ? require("./company-detail-section-group-view.js") : {});
  function create(deps = {}) {
    const { escapeHtml, formatRichText, stripDisplaySourceMarkers, formatEntrySection, renderEntryInlineEdit, renderEntryFieldVersionPanel, renderEntryVersionPanel, renderEntryMainBody, renderEntryQaFloat, renderEntrySourceChips, renderCompanyAliasTags, formatCompanyAliasesForEdit, renderBreadcrumb, renderLiveEntryBanner, buildEntryToc, companyView, personProfileView, documentRef = global.document, scheduleDeferredRender = null, renderResearchExecutionSection = () => "", renderResearchGraphSection = () => "", renderEntryRelations = () => "" } = deps;
    const entryModel = deps.entryModel || entryModelFactory.create?.();
    const { buildEntryBreadcrumbItems, filterSeededPersonSections, filterUsCompanySections, getEntryLeadBody, isReadOnlyMarkdownReport, isUsCompanyEntry, shouldRenderEntryLeadSection } = entryModel;
    const isMarkdownReportEntry = entryModel.isMarkdownReportEntry || ((entry) => entry?.renderMode === "markdown");
    const topActionsView = deps.topActionsView || topActionsFactory.create?.({ escapeHtml, entryReferenceCode: deps.entryReferenceCode, isUsCompanyEntry });
    const { renderEntryTopActions } = topActionsView;
  function renderEntryArticle(entry, sectionEntries, options = {}) {
    const isMarkdownReport = isMarkdownReportEntry(entry);
    const readOnlyReport = isReadOnlyMarkdownReport(entry);
    const isPerson = entry?.type === "人物";
    const isSeededPerson = entry?.type === "人物" && entry?.personProfile?.dataStatus === "seeded";
    const readOnlyEntry = readOnlyReport || isSeededPerson;
    const deferHeavySections = Boolean(options.deferHeavySections);
    const leadFieldKind = isPerson ? "personIntro" : "companyIntro";
    const leadSectionId = isPerson ? "entry-person-intro" : "entry-company-intro";
    const leadBody = getEntryLeadBody(entry);
    const baseVisibleSections = isPerson ? filterSeededPersonSections(sectionEntries) : sectionEntries;
    const visibleSections = isUsCompanyEntry(entry) ? filterUsCompanySections(baseVisibleSections) : baseVisibleSections;
    const renderedSections = isMarkdownReport ? [] : visibleSections
      .map(([title, body]) => {
        const sectionBody = readOnlyEntry
          ? formatEntrySection(title, body, entry)
          : (renderEntryInlineEdit(entry, { kind: "section", title, body }) || formatEntrySection(title, body, entry));
        return { title, body, sectionBody };
      })
      .filter((section) => !isEmptyRenderedSection(section.sectionBody));
    const tocItems = buildEntryToc(entry, renderedSections.map((section) => [section.title, section.body]));
    const topActions = renderEntryTopActions(entry, { isMarkdownReport, readOnlyReport });
    const sectionBlocks = companyDetailSectionGroupView.buildSectionBlocks?.(
      entry?.type,
      renderedSections.map((section) => [section.title, section])
    ) || renderedSections.map((section) => ({ kind: "section", entry: [section.title, section] }));
    let renderedSectionIndex = 0;
    const sectionHtml = sectionBlocks.map((block) => {
      if (block.kind === "group") {
        return companyDetailSectionGroupView.renderGroupHeading(block, { escapeHtml });
      }
      const { title, sectionBody } = block.entry[1];
      renderedSectionIndex += 1;
      return `
      <section class="wiki-section" id="entry-section-${renderedSectionIndex}">
        <div class="section-title-row">
          <h3>${escapeHtml(title)}</h3>
          ${readOnlyEntry ? "" : `<div class="entry-section-actions">
            ${renderSectionActionButton("history", "查看版本", `data-entry-field-versions="${escapeHtml(entry.id)}" data-field-kind="section" data-section-title="${escapeHtml(title)}"`)}
            ${renderSectionActionButton("edit", "编辑本项", `data-edit-entry-section="${escapeHtml(entry.id)}" data-section-title="${escapeHtml(title)}"`)}
          </div>`}
        </div>
        ${sectionBody}
        ${readOnlyEntry ? "" : renderEntryFieldVersionPanel(entry, { kind: "section", title })}
      </section>
    `;
    }).join("");

    const breadcrumbItems = buildEntryBreadcrumbItems(entry);
    return `
      <article class="wiki-article${isMarkdownReport ? " research-report-article" : ""}${entryTypeClass(entry)}">
      ${renderBreadcrumb(breadcrumbItems)}
      ${renderLiveEntryBanner(entry.id)}
      ${entry.type === "公司" && entry.generationStage?.label ? `<div class="entry-generation-stage" data-generation-stage="${escapeHtml(entry.generationStage.code || "")}">${escapeHtml(entry.generationStage.label)}</div>` : ""}
      <div class="article-title">
        <div class="article-heading-main">
          <h2>${escapeHtml(entry.title)}</h2>
        </div>
        <div class="entry-top-actions">
          ${topActions}
        </div>
        <div class="article-summary-row">
          <div class="article-summary-main" id="entry-summary">
            ${renderEntryInlineEdit(entry, { kind: "summary", body: entry.summary || "" }) || `<div class="summary rich-text compact-rich-text">${formatRichText(stripDisplaySourceMarkers(entry.summary))}</div>${renderEntrySourceChips(entry, { limit: 4 })}`}
            ${renderEntryInlineEdit(entry, { kind: "aliases", body: formatCompanyAliasesForEdit(entry) }) || renderCompanyAliasTags(entry)}
          </div>
          ${readOnlyEntry ? "" : `<div class="entry-summary-actions">
            <button class="ghost-button compact-button" type="button" data-entry-field-versions="${entry.id}" data-field-kind="summary">摘要版本</button>
            <button class="ghost-button compact-button" type="button" data-edit-entry-field="${entry.id}" data-field-kind="summary">编辑摘要</button>
            <button class="ghost-button compact-button" type="button" data-entry-field-versions="${entry.id}" data-field-kind="aliases">别名版本</button>
            <button class="ghost-button compact-button" type="button" data-edit-entry-field="${entry.id}" data-field-kind="aliases">编辑别名</button>
          </div>`}
        </div>
        ${readOnlyEntry ? "" : renderEntryFieldVersionPanel(entry, { kind: "summary" })}
        ${readOnlyEntry ? "" : renderEntryFieldVersionPanel(entry, { kind: "aliases" })}
      </div>
      ${tocItems.length ? `<div class="wiki-toc">
        <h4>目录</h4>
        <ol>
          ${tocItems.map((item) => `<li><a href="#${escapeHtml(item.id)}">${escapeHtml(item.label)}</a></li>`).join("")}
        </ol>
      </div>` : ""}
      ${renderEntryVersionPanel(entry)}
      ${isPerson ? renderSeededPersonProfile(entry) : ""}
      ${entry.type === "公司" ? renderCompanyPeopleLinksSection(entry) : ""}
      ${shouldRenderEntryLeadSection(entry) ? `
        <section class="wiki-section wiki-lead-section" id="${leadSectionId}">
          <div class="section-title-row">
            <h3>${escapeHtml(isMarkdownReport ? "研究报告" : (entry.type === "公司" ? "公司介绍" : "人物档案"))}</h3>
            ${readOnlyEntry ? "" : `<div class="entry-section-actions">
              ${renderSectionActionButton("history", "查看版本", `data-entry-field-versions="${escapeHtml(entry.id)}" data-field-kind="${leadFieldKind}"`)}
              ${isMarkdownReport ? "" : renderSectionActionButton("edit", "编辑本项", `data-edit-entry-field="${escapeHtml(entry.id)}" data-field-kind="${leadFieldKind}"`)}
            </div>`}
          </div>
          ${readOnlyEntry || isMarkdownReport ? renderEntryLeadBody(entry, leadBody) : (renderEntryInlineEdit(entry, { kind: leadFieldKind, body: leadBody }) || renderEntryLeadBody(entry, leadBody))}
          ${readOnlyEntry ? "" : renderEntryFieldVersionPanel(entry, { kind: leadFieldKind })}
        </section>
      ` : ""}
      ${sectionHtml}
      ${renderEntryRelations(entry)}
      ${readOnlyReport && entry.type === "行业" ? renderResearchExecutionSection(entry) : ""}
      ${readOnlyReport && entry.type === "行业" ? renderResearchGraphSection(entry) : ""}
      ${entry.type === "公司" ? (deferHeavySections ? renderDeferredEntrySectionPlaceholder(entry, "company-evidence", "来源依据") : companyView.renderCompanyEvidenceSection(entry)) : ""}
      ${entry.type === "公司" ? (deferHeavySections ? renderDeferredEntrySectionPlaceholder(entry, "timeline", "时间线") : companyView.renderEntryTimelineSection(entry)) : ""}
      </article>
      ${renderEntryQaFloat(entry)}
    `;
  }

  function isEmptyRenderedSection(html = "") {
    const raw = String(html || "").trim();
    if (!raw) return true;
    const text = raw
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&quot;/gi, "\"")
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/\s+/g, " ")
      .trim();
    if (!text) return true;
    return /^暂无可确认内容[。.\s]*$/.test(text);
  }

  function renderSectionActionButton(icon, label, attributes) {
    return `<button class="entry-section-icon-button" type="button" ${attributes} aria-label="${label}" title="${label}">${renderSectionActionIcon(icon)}</button>`;
  }

  function renderSectionActionIcon(icon) {
    if (icon === "edit") {
      return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17v3Z"/><path d="m13.5 8.5 3 3"/></svg>`;
    }
    return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/><path d="M12 7v5l3 2"/></svg>`;
  }

  function entryTypeClass(entry = {}) {
    const type = String(entry?.type || "").trim();
    if (type === "行业") return " entry-type-industry";
    if (type === "速递") return " entry-type-weekly";
    if (type === "人物") return " entry-type-person";
    if (type === "公司") return " entry-type-company";
    return "";
  }

  function renderCompanyPeopleLinksSection(entry = {}) {
    const links = normalizeCompanyPeopleLinks(entry.peopleLinks);
    if (!links.length) return "";
    return `
      <section class="wiki-section company-people-links-section" id="entry-company-people">
        <h3>核心人员</h3>
        <div class="company-people-link-list">
          ${links.map((link) => `
            <button class="company-person-link-chip" type="button" data-entry="${escapeHtml(link.personEntryId)}" title="打开${escapeHtml(link.personName)}人物条目">
              ${renderPersonGlyph()}<span>${escapeHtml(link.personName)}${link.role ? ` · ${escapeHtml(localizePersonHistoryText(link.role))}` : ""}</span>
            </button>
          `).join("")}
        </div>
      </section>
    `;
  }

  function normalizeCompanyPeopleLinks(peopleLinks = []) {
    if (!Array.isArray(peopleLinks)) return [];
    const map = new Map();
    for (const link of peopleLinks) {
      const personEntryId = String(link?.personEntryId || link?.personId || "").trim();
      const personName = String(link?.personName || link?.name || "").trim();
      if (!personEntryId || !personName) continue;
      const role = String(link?.role || "").trim();
      const relationType = String(link?.relationType || "current_role").trim();
      map.set(`${personEntryId}:${role}:${relationType}`, { personEntryId, personName, role, relationType });
    }
    return Array.from(map.values()).sort((a, b) => {
      if (a.relationType !== b.relationType) return a.relationType === "current_role" ? -1 : 1;
      return String(a.personName).localeCompare(String(b.personName), "zh-Hans-CN");
    });
  }

  function renderDeferredEntrySectionPlaceholder(entry, section, title) {
    return `
      <section class="wiki-section deferred-entry-section" data-deferred-entry-section="${escapeHtml(section)}" data-entry-id="${escapeHtml(entry.id)}">
        <h3>${escapeHtml(title)}</h3>
        <p class="muted-text">正在整理内容...</p>
      </section>
    `;
  }

  function hydrateDeferredEntrySections(entry) {
    const run = () => {
      companyView?.replaceDeferredEntrySection?.(documentRef, entry, "company-evidence", companyView.renderCompanyEvidenceSection(entry));
      companyView?.replaceDeferredEntrySection?.(documentRef, entry, "timeline", companyView.renderEntryTimelineSection(entry));
    };
    if (global.requestIdleCallback) global.requestIdleCallback(run, { timeout: 250 });
    else if (typeof scheduleDeferredRender === "function") scheduleDeferredRender(run);
    else if (global.requestAnimationFrame) global.requestAnimationFrame(() => global.setTimeout(run, 0));
    else global.setTimeout?.(run, 0);
  }

  function renderEntryLeadBody(entry = {}, body = "") {
    if (entry.type !== "人物") return renderEntryMainBody(entry, body);
    return `<div class="rich-text compact-rich-text">${formatRichText(stripDisplaySourceMarkers(body))}</div>`;
  }

  function renderSeededPersonProfile(entry = {}) {
    return personProfileView?.renderSeededPersonProfile?.(entry) || "";
  }

  function renderPersonGlyph() {
    return personProfileView?.renderPersonGlyph?.() || "";
  }

  function localizePersonHistoryText(value = "") {
    return personProfileView?.localizePersonHistoryText?.(value) || String(value || "");
  }

  function renderLinkIcon() {
    return `<span class="person-link-icon" aria-hidden="true">↗</span>`;
  }

    return { hydrateDeferredEntrySections, renderEntryArticle, renderLinkIcon };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiEntryDetailArticleRenderer = api;
})(typeof window !== "undefined" ? window : globalThis);
