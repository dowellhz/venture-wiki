(function initWikiLocalDraftController(global) {
  function create(deps = {}) {
    const {
      getState = () => ({}),
      setState = () => {},
      reviewViewModel,
      localDraftModel,
      id = (prefix) => `${prefix}_${Date.now().toString(36)}`,
      now = () => new Date().toISOString()
    } = deps;

    function state() {
      const value = getState();
      return value && typeof value === "object" ? value : {};
    }

    function createDraftFromMaterial(item, uploader, channel, options = {}) {
      const sourceId = id("src");
      const requestedType = item.entryType && item.entryType !== "公司" ? item.entryType : "";
      const type = item.companyName ? "公司" : (requestedType || localDraftModel.inferType(`${item.title}\n${item.text}`));
      const title = item.companyName || item.entryName || localDraftModel.inferTitle(item.text, item.title, type);
      const createdAt = options.createdAt || now();
      const source = {
        id: sourceId,
        type: options.sourceType || (channel === "互联网抓取" ? "互联网检索资料" : "员工上传资料"),
        title: item.title,
        uploader,
        channel,
        createdAt,
        fileVersion: options.fileVersion || "v1",
        path: options.path || (item.file ? `browser-local://${item.file.name}` : "pasted://manual-input"),
        summary: localDraftModel.summarize(item.text),
        usedBy: [],
        verified: "AI 已处理，待更新确认"
      };
      const draft = {
        id: id("draft"),
        title,
        type,
        summary: localDraftModel.summarize(item.text),
        sections: localDraftModel.buildSections(type, item.text),
        tags: [type, channel, "AI 草稿", ...(item.companyName ? ["指定公司"] : [])],
        sourceIds: [sourceId],
        confidence: item.text ? "置信度 0.78" : "置信度 0.42",
        createdAt: now()
      };
      const current = state();
      setState({
        ...current,
        sources: [source, ...(current.sources || [])],
        drafts: [draft, ...(current.drafts || [])],
        pipeline: [{ id: id("pipe"), title: item.title, channel, status: "待更新", stepsDone: 5, createdAt: now() }, ...(current.pipeline || [])]
      });
      reviewViewModel?.selectDraft?.(draft.id);
      return { source, draft };
    }

    return { createDraftFromMaterial };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiLocalDraftController = api;
})(typeof window !== "undefined" ? window : globalThis);
