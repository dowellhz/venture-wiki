(function initWikiRichTextEditorController(global) {
  function create(deps = {}) {
    const {
      $ = () => null,
      $$ = () => [],
      escapeHtml = (value) => String(value || ""),
      formatEditorText = (value) => String(value || ""),
      summarizeCompanyIntroSection = (value) => String(value || ""),
      cssEscape = (value) => String(value || ""),
      editorApi = null,
      owner = global,
      richTextEditorView = global.WikiRichTextEditorView?.create?.({ escapeHtml })
    } = deps;
    const getEditorApi = () => editorApi || global.WikiTiptapCompanyIntro;

    global.addEventListener?.("wiki:heavy-runtime", (event) => {
      if (event?.detail?.moduleName !== "tiptap" || event.detail.status !== "ready") return;
      remountVisibleEditors();
    });

    function bindCompanyIntroSync() {
      const introInput = $("#draftCompanyIntroInput");
      const companyIntroSection = $('[data-section-title="公司简介"]');
      if (!introInput || !companyIntroSection) return;
      introInput.addEventListener("input", () => {
        companyIntroSection.value = summarizeCompanyIntroSection(introInput.value);
      });
    }

    function bindEntryCompanyIntroSync() {
      const introInput = $("#entryEditCompanyIntroInput");
      const companyIntroSection = $('[data-entry-section-title="公司简介"]');
      if (!introInput || !companyIntroSection) return;
      introInput.addEventListener("input", () => {
        companyIntroSection.value = summarizeCompanyIntroSection(introInput.value);
      });
    }

    function mountEntryCompanyIntroEditor(value) {
      const container = $("#entryEditCompanyIntroEditor");
      const hiddenInput = $("#entryEditCompanyIntroInput");
      if (!container || !hiddenInput) return;
      owner.entryCompanyIntroEditor?.destroy?.();
      const initialValue = formatEditorText(value || "", { preserveNumberedHeadings: true });
      hiddenInput.value = initialValue;
      mountCompanyIntroEditor({
        container,
        hiddenInput,
        initialValue,
        instanceKey: "entryCompanyIntroEditor"
      });
    }

    function mountDraftCompanyIntroEditor(value) {
      const container = $("#draftCompanyIntroEditor");
      const hiddenInput = $("#draftCompanyIntroInput");
      if (!container || !hiddenInput) return;
      owner.draftCompanyIntroEditor?.destroy?.();
      const initialValue = formatEditorText(value || "", { preserveNumberedHeadings: true });
      hiddenInput.value = initialValue;
      mountCompanyIntroEditor({
        container,
        hiddenInput,
        initialValue,
        instanceKey: "draftCompanyIntroEditor"
      });
    }

    function mountDraftSectionEditors() {
      owner.draftSectionEditors?.forEach?.((editor) => editor?.destroy?.());
      owner.draftSectionEditors = new Map();
      $$("[data-section-editor-title]").forEach((container) => {
        const title = container.dataset.sectionEditorTitle || "";
        const hiddenInput = $(`[data-section-title="${cssEscape(title)}"]`);
        if (!title || !hiddenInput) return;
        const editor = mountGenericRichTextEditor({
          container,
          hiddenInput,
          initialValue: hiddenInput.value || "",
          instanceKey: `draftSection:${title}`
        });
        if (editor) owner.draftSectionEditors.set(title, editor);
      });
    }

    function mountEntrySectionEditors() {
      owner.entrySectionEditors?.forEach?.((editor) => editor?.destroy?.());
      owner.entrySectionEditors = new Map();
      $$("[data-entry-section-editor-title]").forEach((container) => {
        const title = container.dataset.entrySectionEditorTitle || "";
        const hiddenInput = $(`[data-entry-section-title="${cssEscape(title)}"]`);
        if (!title || !hiddenInput) return;
        const editor = mountGenericRichTextEditor({
          container,
          hiddenInput,
          initialValue: hiddenInput.value || "",
          instanceKey: `entrySection:${title}`
        });
        if (editor) owner.entrySectionEditors.set(title, editor);
      });
    }

    function mountCompanyIntroEditor({ container, hiddenInput, initialValue, instanceKey }) {
      const renderFallback = (message = "富文本编辑器未加载，已切换为文本编辑。") => richTextEditorView?.renderFallbackEditor?.({
        container,
        hiddenInput,
        initialValue,
        rows: 14,
        message
      });

      richTextEditorView?.prepareEditorContainer?.(container);
      const activeEditorApi = getEditorApi();
      if (!activeEditorApi?.createCompanyIntroEditor) {
        renderFallback();
        return;
      }
      try {
        owner[instanceKey] = activeEditorApi.createCompanyIntroEditor({
          element: container,
          value: initialValue,
          onUpdate: (text) => {
            hiddenInput.value = text;
            hiddenInput.dispatchEvent(new Event("input"));
          }
        });
        if (!richTextEditorView?.hasEditableArea?.(container)) {
          renderFallback("富文本编辑器没有生成可编辑区域，已切换为文本编辑。");
        }
      } catch (error) {
        renderFallback(`富文本编辑器初始化失败，已切换为文本编辑：${error.message}`);
      }
    }

    function mountGenericRichTextEditor({ container, hiddenInput, initialValue }) {
      const renderFallback = (message = "富文本编辑器未加载，已切换为文本编辑。") => richTextEditorView?.renderFallbackEditor?.({
        container,
        hiddenInput,
        initialValue,
        rows: 10,
        message
      });

      richTextEditorView?.prepareEditorContainer?.(container);
      const activeEditorApi = getEditorApi();
      if (!activeEditorApi?.createRichTextEditor) return renderFallback();
      try {
        const editor = activeEditorApi.createRichTextEditor({
          element: container,
          value: initialValue,
          onUpdate: (text) => {
            hiddenInput.value = text;
            hiddenInput.dispatchEvent(new Event("input"));
          }
        });
        if (!richTextEditorView?.hasEditableArea?.(container)) {
          return renderFallback("富文本编辑器没有生成可编辑区域，已切换为文本编辑。");
        }
        return editor;
      } catch (error) {
        return renderFallback(`富文本编辑器初始化失败，已切换为文本编辑：${error.message}`);
      }
    }

    function remountVisibleEditors() {
      if ($("#entryEditCompanyIntroEditor")) {
        mountEntryCompanyIntroEditor($("#entryEditCompanyIntroInput")?.value || "");
        mountEntrySectionEditors();
      }
      if ($("#draftCompanyIntroEditor")) {
        mountDraftCompanyIntroEditor($("#draftCompanyIntroInput")?.value || "");
        mountDraftSectionEditors();
      }
    }

    return {
      bindCompanyIntroSync,
      bindEntryCompanyIntroSync,
      mountEntryCompanyIntroEditor,
      mountDraftCompanyIntroEditor,
      mountDraftSectionEditors,
      mountEntrySectionEditors,
      mountCompanyIntroEditor,
      mountGenericRichTextEditor
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiRichTextEditorController = api;
})(typeof window !== "undefined" ? window : globalThis);
