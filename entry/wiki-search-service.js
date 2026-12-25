const { embedWithIdentity, embeddingIdentityKey } = require("../shared-ai/embedding-identity.js");
const {
  classifyTitleMatch,
  fuseWikiSearchRankings
} = require("./wiki-search-rank-fusion.js");
const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");

function createWikiSearchService({
  appendAuditEvent = async () => {},
  postgresWikiStore,
  vectorStore,
  embeddingService
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);
  async function searchWikiEntries(payload = {}, context = {}) {
    const query = String(payload.query || "").trim();
    const limit = Math.min(20, Math.max(1, Number(payload.limit || 8)));
    if (query.length < 2) return Result.ok({ query, mode: "empty", results: [] });
    const measure = async (stage, task) => {
      const start = performance.now();
      try {
        return await task();
      } finally {
        context.onTiming?.(stage, Math.round(performance.now() - start));
      }
    };
    const useVector = vectorStore?.isEnabled?.() && embeddingService?.embedTexts;
    const embed = () => measure("embedding", () => embedWithIdentity(embeddingService, [query]));
    // For interactive searches overlap the remote call with text retrieval. Handle
    // rejection immediately, even if the text lookup fails before we join it.
    const embedding = useVector && context.onTextResults && postgresWikiStore?.searchEntriesByText
      ? embed().then(Result.ok, Result.fail) : null;
    // The indexed title lookup can return a clickable result before either text scan.
    const preview = context.onTextResults && postgresWikiStore?.searchExactWikiTitles
      ? await measure("titles", () => readTitlePreview(query, limit)) : [];
    if (context.isCancelled?.()) return Result.fail("Search cancelled");
    if (preview.length) context.onTextResults(preview);
    const [textState, usResults] = await Promise.all([
      measure("entries", () => readTextSearchState(query, limit)),
      measure("overseas", () => readUsCompanySearchResults(query, limit))
    ]);
    if (!textState.ok && !usResults.length) {
      return Result.fail(textState.error, { query, mode: "unavailable", results: [] });
    }
    const textResults = fallbackEntrySearch(textState, query, limit);
    const textRankings = [
      { method: "text", items: textResults },
      { method: "us-text", items: usResults }
    ];
    if (useVector) {
      if (!preview.length && context.onTextResults && (textResults.length || usResults.length)) {
        context.onTextResults(fuseWikiSearchRankings(textRankings, { query, limit }));
      }
      try {
        const prepared = embedding ? await embedding : null;
        if (prepared?.ok === false) throw new Error(prepared.error);
        if (context.isCancelled?.()) return Result.fail("Search cancelled");
        const generated = prepared ? prepared.getValue() : await embed();
        const [queryEmbedding] = generated.vectors;
        const rows = await measure("vector", () => vectorStore.search({
          companyName: "", sourceIds: [], queryEmbedding,
          embeddingModel: embeddingIdentityKey(generated.identity), limit: Math.max(limit * 4, 16)
        }));
        if (context.isCancelled?.()) return Result.fail("Search cancelled");
        const state = await measure("hydrate", () => readVectorSearchState(rows || []));
        const byKey = new Map();
        for (const row of rows || []) {
          const entry = findEntryForVectorRow(row, state);
          const key = entry?.id || row.company_name || row.source_id || row.id;
          if (!key) continue;
          const current = byKey.get(key);
          const score = Number(row.score || 0);
          if (current && current.score >= score) continue;
          byKey.set(key, {
            entryId: entry?.id || "",
            title: entry?.title || row.company_name || sourceTitleForRow(row, state) || "匹配资料",
            type: entry?.type || "资料",
            summary: compactSearchText(entry?.summary || row.content, 160),
            snippet: compactSearchText(row.content, 220),
            sourceTitle: compactSearchText(sourceTitleForRow(row, state), 90),
            score,
            method: "vector",
            titleMatch: classifyTitleMatch(query, [
              entry?.title,
              ...(Array.isArray(entry?.aliases) ? entry.aliases : [])
            ])
          });
        }
        const vectorResults = Array.from(byKey.values())
          .sort((a, b) => b.score - a.score)
          .slice(0, limit);
        const results = fuseWikiSearchRankings([
          ...textRankings,
          { method: "vector", items: vectorResults }
        ], { query, limit });
        if (vectorResults.length && results.length) {
          await audit.record("wiki.search.vector", {
            actor: "左侧搜索",
            query,
            count: results.length,
            ranking: "rrf",
            channels: activeSearchChannels(textRankings, vectorResults)
          });
          return Result.ok({ query, mode: textResults.length || usResults.length ? "vector+text" : "vector", results });
        }
      } catch (error) {
        await audit.record("wiki.search.vector.failure", { actor: "左侧搜索", query, reason: error.message });
      }
    }
    const results = fuseWikiSearchRankings(textRankings, { query, limit });
    await audit.record("wiki.search.text", {
      actor: "左侧搜索",
      query,
      count: results.length,
      ranking: "rrf",
      channels: activeSearchChannels(textRankings)
    });
    return Result.ok({ query, mode: "text", results });
  }

  async function readTitlePreview(query, limit) {
    try {
      const { entries, companies } = await postgresWikiStore.searchExactWikiTitles(query, { limit });
      return fuseWikiSearchRankings([
        { method: "text", items: fallbackEntrySearch({ entries }, query, limit) },
        { method: "us-text", items: fallbackUsCompanySearch(companies, query, limit) }
      ], { query, limit });
    } catch (error) {
      await audit.record("wiki.search.title.failure", { actor: "左侧搜索", code: error.code || error.name });
      return [];
    }
  }

  async function readTextSearchState(query, limit) {
    if (postgresWikiStore?.searchEntriesByText) {
      const entries = await postgresWikiStore.searchEntriesByText(query, { limit });
      return Result.ok({ entries, sources: [] });
    }
    await audit.record("wiki.search.unavailable", { actor: "左侧搜索", query, reason: "postgres text search unavailable" });
    return Result.fail("Search repository not enabled", { entries: [], sources: [] });
  }

  async function readUsCompanySearchResults(query, limit) {
    if (!postgresWikiStore?.searchUsCompanyRecords && !postgresWikiStore?.readUsCompanyRecords) return [];
    try {
      const records = postgresWikiStore.searchUsCompanyRecords
        ? await postgresWikiStore.searchUsCompanyRecords(query, { limit })
        : await postgresWikiStore.readUsCompanyRecords();
      return fallbackUsCompanySearch(records, query, limit);
    } catch (error) {
      await audit.record("wiki.search.us.failure", { actor: "左侧搜索", query, reason: error.message });
      return [];
    }
  }

  async function readVectorSearchState(rows = []) {
    const safeRows = Array.isArray(rows) ? rows : [];
    if (!safeRows.length) return { entries: [], sources: [] };
    const companyNames = Array.from(new Set(safeRows.map((row) => String(row.company_name || "").trim()).filter(Boolean)));
    const sourceIds = Array.from(new Set(safeRows.filter((row) => !row.metadata?.sourceTitle).map((row) => String(row.source_id || "").trim()).filter(Boolean)));
    const canReadEntries = Boolean(postgresWikiStore?.readEntriesByNames);
    const canReadSources = Boolean(postgresWikiStore?.readSourcesByIds);
    if (canReadEntries || canReadSources) {
      const [entries, sources] = await Promise.all([
        canReadEntries && companyNames.length ? postgresWikiStore.readEntriesByNames(companyNames, { projection: "search" }) : [],
        canReadSources && sourceIds.length ? postgresWikiStore.readSourcesByIds(sourceIds, { projection: "title" }) : []
      ]);
      return { entries, sources };
    }
    await audit.record("wiki.search.vector.unavailable", { actor: "左侧搜索", rows: safeRows.length, reason: "postgres vector hydration unavailable" });
    return { entries: [], sources: [] };
  }

  return { searchWikiEntries };
}

function compactSearchText(value, limit = 180) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, limit).trim();
}

function entrySearchText(entry, sources = []) {
  const sourceText = (entry.sourceIds || [])
    .map((sourceId) => sources.find((source) => source.id === sourceId))
    .filter(Boolean)
    .map((source) => [source.title, source.summary, source.path].join(" "))
    .join(" ");
  return [
    entry.title,
    entry.type,
    entry.summary,
    entry.searchDocument,
    entry.companyIntro,
    entry.companyIntroData ? JSON.stringify(entry.companyIntroData) : "",
    ...(entry.tags || []),
    ...Object.values(entry.sections || {}),
    sourceText
  ].join(" ");
}

function sourceTitleForRow(row, state) {
  const source = (state.sources || []).find((item) => item.id === row.source_id);
  return row.metadata?.sourceTitle || source?.title || row.source_id || "";
}

function findEntryForVectorRow(row, state) {
  const companyName = String(row.company_name || "").trim();
  if (!companyName) return null;
  return (state.entries || []).find((entry) => {
    const aliases = Array.isArray(entry.aliases) ? entry.aliases : [];
    return entry.title === companyName || aliases.includes(companyName);
  }) || null;
}

function fallbackEntrySearch(state, query, limit) {
  const keywords = String(query || "").toLowerCase().split(/\s+/).filter(Boolean);
  if (!keywords.length) return [];
  const hasNamedEntryMatch = (state.entries || []).some((entry) => {
    const aliasText = Array.isArray(entry.aliases) ? entry.aliases.join(" ").toLowerCase() : "";
    const titleAliasText = `${entry.title} ${aliasText}`.toLowerCase();
    return keywords.some((keyword) => keyword.length >= 2 && titleAliasText.includes(keyword));
  });
  return (state.entries || [])
    .map((entry) => {
      const haystack = entrySearchText(entry, state.sources || []).toLowerCase();
      const aliasText = Array.isArray(entry.aliases) ? entry.aliases.join(" ").toLowerCase() : "";
      const titleAliasText = `${entry.title} ${aliasText}`.toLowerCase();
      const titleMatch = classifyTitleMatch(query, [
        entry.title,
        ...(Array.isArray(entry.aliases) ? entry.aliases : []),
        ...(Array.isArray(entry.companyAliases) ? entry.companyAliases : [])
      ]);
      const titleHit = keywords.some((keyword) => titleAliasText.includes(keyword)) ? 10 : 0;
      const hits = keywords.reduce((sum, keyword) => sum + (haystack.includes(keyword) ? 1 : 0), 0);
      if (hasNamedEntryMatch && !titleHit) return null;
      if (keywords.length > 1 && !titleHit && hits < keywords.length) return null;
      if (!hits && !titleHit) return null;
      return {
        entryId: entry.id,
        title: entry.title,
        type: entry.type,
        summary: compactSearchText(entry.summary || Object.values(entry.sections || {})[0] || "", 160),
        snippet: compactSearchText(entrySearchText(entry, state.sources || []), 220),
        score: titleHit + hits,
        method: "text",
        titleMatch
      };
    })
    .filter(Boolean)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

function fallbackUsCompanySearch(records = [], query, limit) {
  const keywords = String(query || "").toLowerCase().split(/\s+/).filter(Boolean);
  if (!keywords.length || !Array.isArray(records)) return [];
  return records
    .map((company) => {
      const id = company?.id || company?.companyId || "";
      const title = companyTitle(company);
      const titleCandidates = [title, company?.nameEn, company?.nameZh, company?.companyName].filter(Boolean);
      const titleText = titleCandidates.join(" ").toLowerCase();
      const haystack = usCompanySearchText(company).toLowerCase();
      const titleMatch = classifyTitleMatch(query, titleCandidates);
      const titleHit = keywords.some((keyword) => keyword.length >= 2 && titleText.includes(keyword)) ? 10 : 0;
      const hits = keywords.reduce((sum, keyword) => sum + (haystack.includes(keyword) ? 1 : 0), 0);
      if (!id || (!hits && !titleHit)) return null;
      if (keywords.length > 1 && !titleHit && hits < keywords.length) return null;
      return {
        id,
        usCompanyId: id,
        title: title || id,
        type: "US公司",
        sourceTitle: "US库",
        summary: compactSearchText(company?.oneLinerZh || company?.summary || company?.oneLinerEn || company?.descriptionZh || company?.descriptionEn || "", 160),
        snippet: compactSearchText(usCompanySearchText(company), 220),
        score: titleHit + hits,
        method: "us-text",
        titleMatch
      };
    })
    .filter(Boolean)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

function companyTitle(company = {}) {
  company = company || {};
  return company.title || company.nameEn || company.companyName || company.nameZh || "";
}

function usCompanySearchText(company = {}) {
  company = company || {};
  const sections = company.sections && typeof company.sections === "object" ? Object.values(company.sections) : [];
  return [
    companyTitle(company),
    company.nameEn,
    company.nameZh,
    company.companyName,
    company.oneLinerZh,
    company.oneLinerEn,
    company.summary,
    company.descriptionZh,
    company.descriptionEn,
    ...(Array.isArray(company.tags) ? company.tags : []),
    ...sections
  ].join(" ");
}

function activeSearchChannels(rankings = [], vectorResults = []) {
  const channels = rankings
    .filter((ranking) => Array.isArray(ranking.items) && ranking.items.length)
    .map((ranking) => ranking.method);
  if (vectorResults.length) channels.push("vector");
  return channels;
}

module.exports = {
  createWikiSearchService,
  _test: {
    compactSearchText,
    companyTitle,
    entrySearchText,
    fallbackEntrySearch,
    fallbackUsCompanySearch,
    findEntryForVectorRow,
    sourceTitleForRow,
    usCompanySearchText
  }
};
