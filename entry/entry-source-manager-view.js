(function initEntrySourceManagerView(global) {
  function create(deps = {}) {
    const {
      query = () => null,
      queryAll = () => [],
      escapeHtml = (value) => String(value || ""),
      cssEscape = (value) => global.CSS?.escape?.(String(value || "")) || String(value || "")
    } = deps;

    function ensureTrailingUrlInput(entryId) {
      const list = query(`[data-source-url-list="${cssEscape(entryId)}"]`);
      if (!list) return;
      const inputs = queryAll(`[data-source-url-input="${cssEscape(entryId)}"]`);
      const last = inputs[inputs.length - 1];
      if (!last || !last.value.trim()) return;
      list.insertAdjacentHTML("beforeend", `
        <label>
          来源 URL
          <input data-source-url-input="${escapeHtml(entryId)}" placeholder="https://..." />
        </label>
      `);
    }

    function ensureTrailingFileInput(entryId) {
      const list = query(`[data-source-file-list="${cssEscape(entryId)}"]`);
      if (!list) return;
      const inputs = queryAll(`[data-source-file-input="${cssEscape(entryId)}"]`);
      const last = inputs[inputs.length - 1];
      if (!last || !last.files?.length) return;
      list.insertAdjacentHTML("beforeend", `
        <label>
          上传文件
          <input type="file" data-source-file-input="${escapeHtml(entryId)}" accept=".txt,.md,.markdown,.csv,.json,.pdf,.doc,.docx,.rtf,.odt,.pptx,.xlsx,.html,.htm,text/*,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.presentationml.presentation,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" />
        </label>
      `);
    }

    function setRegenerateButtonEnabled(entryId, enabled) {
      const button = query(`[data-regenerate-entry="${cssEscape(entryId)}"]`);
      if (!button) return;
      button.disabled = !enabled;
      button.classList.toggle("enabled", enabled);
    }

    return {
      ensureTrailingUrlInput,
      ensureTrailingFileInput,
      setRegenerateButtonEnabled
    };
  }

  global.WikiEntrySourceManagerView = { create };
})(window);
