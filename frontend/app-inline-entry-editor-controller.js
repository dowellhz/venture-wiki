(function initWikiAppInlineEntryEditorController(global) {
  function create(deps = {}) {
    const {
      query = () => null,
      entryDetailViewModel,
      richTextEditorController,
      escapeHtml = (value) => String(value || ""),
      formatEditorText = (value) => String(value || "")
    } = deps;

    function renderEntryInlineEdit(entry, target) {
      if (!entryDetailViewModel.isInlineEditTarget(entry, target)) return "";
      const title = target.kind === "section" ? target.title : inlineEditLabel(target.kind);
      const value = formatEditorText(target.body || "", { preserveNumberedHeadings: target.kind === "companyIntro" });
      const editorMarkup = target.kind === "aliases"
        ? `<textarea data-inline-entry-value rows="5" placeholder="每行一个别名，也可以用逗号或顿号分隔">${escapeHtml(value)}</textarea><span class="field-hint">每行一个别名；保存时会自动去重。不要填写产品名。</span>`
        : `<input type="hidden" data-inline-entry-value value="${escapeHtml(value)}" />
       <div class="${target.kind === "companyIntro" ? "company-intro-editor-shell" : "section-rich-editor-shell"} inline-rich-editor-shell" data-inline-entry-editor="${escapeHtml(target.kind)}" tabindex="0"></div>`;
      return `
    <div class="inline-entry-editor">
      <label>
        ${escapeHtml(title)}
        ${editorMarkup}
      </label>
      <div class="draft-actions compact-actions">
        <button class="primary-button compact-button" type="button" data-save-entry-inline="${escapeHtml(entry.id)}" data-field-kind="${escapeHtml(target.kind)}" data-section-title="${escapeHtml(target.title || "")}">保存本项</button>
        <button class="ghost-button compact-button" type="button" data-cancel-entry-inline>取消</button>
      </div>
    </div>
  `;
    }

    function mountInlineEntryEditor() {
      const container = query("[data-inline-entry-editor]");
      const hiddenInput = query("[data-inline-entry-value]");
      if (!container || !hiddenInput) return;
      global.inlineEntryEditor?.destroy?.();
      const kind = container.dataset.inlineEntryEditor || "section";
      const initialValue = hiddenInput.value || "";
      if (kind === "companyIntro") {
        richTextEditorController.mountCompanyIntroEditor({
          container,
          hiddenInput,
          initialValue,
          instanceKey: "inlineEntryEditor"
        });
        return;
      }
      global.inlineEntryEditor = richTextEditorController.mountGenericRichTextEditor({
        container,
        hiddenInput,
        initialValue,
        instanceKey: `inlineEntryEditor:${kind}`
      });
    }

    function inlineEditLabel(kind) {
      return {
        summary: "摘要",
        aliases: "公司别名",
        companyIntro: "公司介绍"
      }[kind] || "内容";
    }

    return { renderEntryInlineEdit, mountInlineEntryEditor, inlineEditLabel };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiAppInlineEntryEditorController = api;
})(typeof window !== "undefined" ? window : globalThis);
