(function initWikiEntryDetailTopActionsView(global) {
  function create(deps = {}) {
    const { escapeHtml, entryReferenceCode, isUsCompanyEntry } = deps;
  function renderEntryTopActions(entry, { isMarkdownReport, readOnlyReport } = {}) {
    const entryId = escapeHtml(entry.id);
    const isSeededPerson = entry?.type === "人物" && entry?.personProfile?.dataStatus === "seeded";
    const isPerson = entry?.type === "人物";
    const typeLabel = readOnlyReport ? researchTemplateLabel(entry) : entry.type;
    const deleteAction = isUsCompanyEntry(entry) ? "data-us-company-delete" : "data-delete-entry";
    const actions = [
      `<span class="tag">${escapeHtml(typeLabel)}</span>`
    ];
    if (isSeededPerson) {
      actions.push(`<span class="tag">CEO 种子</span>`);
      actions.push(`<span class="tag">待完善</span>`);
      actions.push(`<button class="ghost-button compact-button" type="button" data-promote-seeded-person="${entryId}">转为正式条目</button>`);
      actions.push(`<button class="ghost-button compact-button" type="button" data-download-entry-pptx="${entryId}">下载 PPT</button>`);
      actions.push(`<button class="ghost-button compact-button" type="button" data-download-entry-pdf="${entryId}">下载 PDF</button>`);
      return actions.join("");
    }
    if (!readOnlyReport) {
      actions.push(`<span class="tag">编号 ${entryReferenceCode(entry)}</span>`);
      actions.push(`<span class="tag">${escapeHtml(entry.status)}</span>`);
      if (entry.watch) actions.push(`<span class="tag">重点监控</span>`);
      if (isPerson) {
        actions.push(`<button class="ghost-button compact-button" type="button" data-person-enrichment="${entryId}">补全资料</button>`);
        actions.push(`<button class="ghost-button compact-button" type="button" data-person-search-clues="${entryId}">搜索线索</button>`);
      }
    }
    actions.push(`<button class="ghost-button compact-button" type="button" data-watch-entity="${entryId}" data-watch-ref-type="${isUsCompanyEntry(entry) ? "us_company" : "wiki_entry"}" data-watch-label="${escapeHtml(entry.title || "")}">关注更新</button>`);
    if (!isUsCompanyEntry(entry)) {
      actions.push(`<button class="ghost-button compact-button" type="button" data-download-entry-pptx="${entryId}">下载 PPT</button>`);
    }
    actions.push(`<button class="ghost-button compact-button" type="button" data-download-entry-pdf="${entryId}">下载 PDF</button>`);
    if (readOnlyReport) {
      actions.push(`<button class="ghost-button compact-button" type="button" data-download-entry-markdown="${entryId}">下载 Markdown</button>`);
      if (entry.type === "行业") actions.push(`<button class="ghost-button compact-button" type="button" data-rebuild-research-graph="${entryId}">重建图谱</button>`);
      actions.push(`<button class="ghost-button compact-button danger-button" type="button" ${deleteAction}="${entryId}">删除条目</button>`);
      return actions.join("");
    }
    actions.push(`<button class="ghost-button compact-button" type="button" data-entry-versions="${entryId}">版本</button>`);
    if (!isMarkdownReport) actions.push(`<button class="ghost-button compact-button" type="button" data-edit-entry="${entryId}">编辑全部</button>`);
    actions.push(`<button class="ghost-button compact-button danger-button" type="button" ${deleteAction}="${entryId}">删除条目</button>`);
    return actions.join("");
  }

  function researchTemplateLabel(entry = {}) {
    const labels = {
      industry_overview: "行业概览",
      technical: "技术研究",
      commercial: "商业前景",
      investment: "投资价值",
      paper_analysis: "论文解读",
      prospectus_analysis: "招股书解读",
      weekly_financing: "投融资速递"
    };
    const key = String(entry.researchTemplate || entry.researchPlan?.template || "").trim();
    return entry.researchPlan?.templateLabel || labels[key] || entry.type || "行业";
  }

    return { renderEntryTopActions, researchTemplateLabel };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiEntryDetailTopActionsView = api;
})(typeof window !== "undefined" ? window : globalThis);
