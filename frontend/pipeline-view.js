(function initWikiPipelineView(global) {
  function renderPipelineListHtml({ pipeline = [], escapeHtml, formatDisplayTimestamp }) {
    return pipeline.map((item) => `
      <div class="pipeline-item">
        <strong>${escapeHtml(item.title)}</strong>
        <div class="entry-meta"><span>${escapeHtml(item.channel)}</span><span>${escapeHtml(item.status)}</span><span>${escapeHtml(formatDisplayTimestamp(item.createdAt) || "")}</span></div>
        <div class="stepper" aria-label="处理进度">
          ${Array.from({ length: 6 }, (_, index) => `<span class="${index < item.stepsDone ? "done" : ""}"></span>`).join("")}
        </div>
        <p class="muted">接收 / 解析 / 摘要 / 分类 / 草稿 / 审核</p>
      </div>
    `).join("");
  }

  function renderPipelineView({ $, pipeline, escapeHtml, formatDisplayTimestamp }) {
    const list = $("#pipelineList");
    if (!list) return;
    list.innerHTML = renderPipelineListHtml({ pipeline, escapeHtml, formatDisplayTimestamp });
  }

  global.WikiPipelineView = { renderPipelineView, renderPipelineListHtml };
})(window);
