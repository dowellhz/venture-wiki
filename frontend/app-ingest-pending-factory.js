(function initWikiAppIngestPendingFactory(global) {
  function create(deps = {}) {
    const {
      ingestViewModel
    } = deps;

    function createIngestPending({ companyName, uploader, channel, fileCount, hasText, entryType = "公司", deepResearch = false }) {
      return ingestViewModel.createIngestPending({ companyName, uploader, channel, fileCount, hasText, entryType, deepResearch });
    }

    function createRegeneratePending(entry) {
      return ingestViewModel.createGenericPending({
        prefix: "job_regenerate",
        title: `${entry.title} 重新生成中`,
        companyName: entry.title,
        uploader: "当前用户",
        channel: "条目重新生成",
        fileCount: entry.sourceIds?.length || 0,
        hasText: false,
        message: "正在读取该条目的来源记录，并交给 DeepSeek 重新整理成待更新内容。",
        steps: [
          { name: "读取原条目来源", state: "running" },
          { name: "后台解析补充文件", state: "pending" },
          { name: "DeepSeek 重新整理草稿", state: "pending" },
          { name: "写入更新队列", state: "pending" }
        ]
      });
    }

    function createLintResearchPending(finding) {
      return ingestViewModel.createGenericPending({
        prefix: "job_lint_research",
        title: `${finding?.title || "条目"} 补检索中`,
        companyName: finding?.title || "",
        uploader: "当前用户",
        channel: "Wiki 清洗补检索",
        fileCount: 0,
        hasText: true,
        message: "正在根据清洗问题检索公开资料，并生成新的待更新内容。",
        steps: [
          { name: "读取清洗问题", state: "running" },
          { name: "互联网搜索公开资料", state: "pending" },
          { name: "DeepSeek 精修结构化草稿", state: "pending" },
          { name: "写入更新队列", state: "pending" }
        ]
      });
    }

    return { createIngestPending, createRegeneratePending, createLintResearchPending };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiAppIngestPendingFactory = api;
})(typeof window !== "undefined" ? window : globalThis);
