(function initWikiRichTextEditorView(global) {
  function create(deps = {}) {
    const {
      escapeHtml = (value) => String(value || ""),
      EventRef = global.Event
    } = deps;

    function prepareEditorContainer(container) {
      container.classList.remove("company-intro-editor-fallback");
      container.innerHTML = "";
    }

    function renderFallbackEditor({ container, hiddenInput, initialValue = "", rows = 10, message = "富文本编辑器未加载，已切换为文本编辑。" }) {
      container.classList.add("company-intro-editor-fallback");
      container.innerHTML = `
        <div class="company-intro-editor-status">${escapeHtml(message)}</div>
        <textarea class="company-intro-fallback-textarea" rows="${escapeHtml(rows)}">${escapeHtml(initialValue)}</textarea>
      `;
      const fallback = container.querySelector("textarea");
      fallback.addEventListener("input", () => {
        hiddenInput.value = fallback.value;
        hiddenInput.dispatchEvent(new EventRef("input"));
      });
      return null;
    }

    function hasEditableArea(container) {
      return Boolean(container.querySelector("[contenteditable='true']"));
    }

    return {
      prepareEditorContainer,
      renderFallbackEditor,
      hasEditableArea
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiRichTextEditorView = api;
})(typeof window !== "undefined" ? window : globalThis);
