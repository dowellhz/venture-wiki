(function initWikiEntryEditView(global) {
  const companyDetailSectionGroupView = global.WikiCompanyDetailSectionGroupView || (typeof require !== "undefined" ? require("./company-detail-section-group-view.js") : {});

  function create(deps = {}) {
    const {
      query = () => null,
      escapeHtml = (value) => String(value || ""),
      formatEditorText = (value) => String(value || "")
    } = deps;

    function renderEntryEditor({ entry, entrySections, templates, aliasesLabel, bodyLabel, entryBody, formattedAliases }) {
      const target = query("#entryDetail");
      if (!entry || !target) return false;
      target.innerHTML = renderEntryEditorHtml({ entry, entrySections, templates, aliasesLabel, bodyLabel, entryBody, formattedAliases });
      return true;
    }

    function renderEntryEditorHtml({ entry, entrySections = {}, templates = {}, aliasesLabel = "别名", bodyLabel = "公司介绍", entryBody = "", formattedAliases = "" }) {
      return `
        <article class="wiki-article">
          <div class="article-title">
            <div>
              <h2>编辑条目</h2>
              <p class="summary">${escapeHtml(entry.title)}</p>
            </div>
          </div>
          <div class="draft-editor-head">
            <label>
              条目标题
              <input id="entryEditTitleInput" value="${escapeHtml(entry.title)}" />
            </label>
            <label>
              条目类型
              <select id="entryEditTypeInput">
                ${Object.keys(templates).map((type) => `<option ${type === entry.type ? "selected" : ""}>${type}</option>`).join("")}
              </select>
            </label>
          </div>
          <label class="draft-summary-field">
            ${escapeHtml(aliasesLabel)}
            <textarea id="entryEditAliasesInput" rows="5" placeholder="每行一个别名，例如：
XSKY
星辰天合
xsky.com">${escapeHtml(formattedAliases)}</textarea>
          </label>
          <label class="draft-summary-field">
            摘要
            <textarea id="entryEditSummaryInput" rows="4">${escapeHtml(formatEditorText(entry.summary || "", { singleLine: true }))}</textarea>
          </label>
          <div class="company-intro-edit-field form-stack">
            <div class="field-label">${escapeHtml(bodyLabel)}</div>
            <input id="entryEditCompanyIntroInput" type="hidden" value="${escapeHtml(formatEditorText(entryBody, { preserveNumberedHeadings: true }))}" />
            <div id="entryEditCompanyIntroEditor" class="company-intro-editor-shell" tabindex="0"></div>
          </div>
          <div class="draft-section-grid">
            ${entrySectionBlocks(entry, entrySections).map(renderEntrySectionBlock).join("")}
          </div>
          <div class="draft-actions">
            <button class="primary-button" type="button" data-save-entry="${entry.id}">保存修改</button>
            <button class="ghost-button" type="button" data-cancel-entry-edit="${entry.id}">取消</button>
          </div>
        </article>
      `;
    }

    function entrySectionBlocks(entry = {}, entrySections = {}) {
      const entries = Object.entries(entrySections || {});
      return companyDetailSectionGroupView.buildSectionBlocks?.(entry?.type, entries)
        || entries.map((sectionEntry) => ({ kind: "section", entry: sectionEntry }));
    }

    function renderEntrySectionBlock(block = {}) {
      if (block.kind === "group") {
        return companyDetailSectionGroupView.renderGroupHeading(block, { escapeHtml, className: "draft-section-group" });
      }
      const [title, body] = block.entry || [];
      return `
        <div class="draft-section-editor">
          <span>${escapeHtml(title)}</span>
          <input type="hidden" data-entry-section-title="${escapeHtml(title)}" value="${escapeHtml(formatEditorText(body))}" />
          <div class="section-rich-editor-shell" data-entry-section-editor-title="${escapeHtml(title)}" tabindex="0"></div>
        </div>
      `;
    }

    return { renderEntryEditor, renderEntryEditorHtml };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiEntryEditView = api;
})(typeof window !== "undefined" ? window : globalThis);
