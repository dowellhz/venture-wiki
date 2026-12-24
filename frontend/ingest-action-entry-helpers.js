(function initWikiIngestActionEntryHelpers(global) {
  function create(deps = {}) {
    const {
      entries = () => [],
      sources = () => [],
      findExistingEntryForIngestOverride = null,
      collectRegenerateClientSourcesOverride = null,
      normalizeEntryName = defaultNormalizeEntryName,
      parseCompanyAliases = defaultParseCompanyAliases
    } = deps;

    function collectRegenerateClientSources(entryId) {
      if (typeof collectRegenerateClientSourcesOverride === "function") return collectRegenerateClientSourcesOverride(entryId);
      const entry = entries().find((item) => item.id === entryId);
      if (!entry) return [];
      const ids = new Set(entry.sourceIds || []);
      return sources()
        .filter((source) => ids.has(source.id))
        .filter((source) => source.channel === "人工添加 URL" || source.channel === "人工添加文件" || source.pendingExtraction || source.sourcePriority === "upload-first")
        .map((source) => JSON.parse(JSON.stringify(source)));
    }

    function findExistingEntryForIngest(type, name) {
      if (typeof findExistingEntryForIngestOverride === "function") return findExistingEntryForIngestOverride(type, name);
      const normalized = normalizeEntryName(name);
      if (!normalized) return null;
      return entries().find((entry) => {
        if (entry.type !== type || entry.status !== "已发布") return false;
        if (type !== "公司") return normalizeEntryName(entry.title) === normalized;
        const names = [entry.title, ...parseCompanyAliases(entry.companyAliases || "")];
        return names.some((item) => normalizeEntryName(item) === normalized);
      }) || null;
    }

    return {
      collectRegenerateClientSources,
      findExistingEntryForIngest
    };
  }

  function defaultNormalizeEntryName(value) {
    return String(value || "").trim().toLowerCase();
  }

  function defaultParseCompanyAliases(value) {
    if (Array.isArray(value)) return value;
    return String(value || "").split(/[、,，;；\n\r/｜|]/).map((item) => item.trim()).filter(Boolean);
  }

  const api = { create, defaultNormalizeEntryName, defaultParseCompanyAliases };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiIngestActionEntryHelpers = api;
})(typeof window !== "undefined" ? window : globalThis);
