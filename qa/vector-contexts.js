const { embedWithIdentity, embeddingIdentityKey } = require("../shared-ai/embedding-identity.js");
const {
  inferVectorSourceType,
  normalizeQueryKey
} = require("./retrieval-strategy.js");
const { buildSourceDocumentFusionKey } = require("./context-rank-fusion.js");
const { isGeneratedResearchSource } = require("./citation-provenance-policy.js");

async function buildVectorContexts(entry, question, options) {
  if (!options.vectorStore?.isEnabled?.() || !options.embeddingService?.embedTexts) return [];
  const queries = buildQaSearchQueries(question, entry, options.searchQueries);
  const scopedSourceIds = Array.from(new Set((entry ? entry.sourceIds : options.sourceIds || [])
    .map((id) => String(id || "").trim())
    .filter(Boolean)));
  if (!scopedSourceIds.length) return [];
  try {
    const generated = await embedWithIdentity(options.embeddingService, queries, options);
    const embeddings = generated.vectors;
    const rowGroups = await Promise.all(embeddings.map((queryEmbedding, index) => (
      options.vectorStore.search({
        companyName: "",
        sourceIds: scopedSourceIds,
        queryEmbedding,
        embeddingModel: embeddingIdentityKey(generated.identity),
        limit: entry ? 10 : 12
      }).then((queryRows) => queryRows.map((row) => ({ ...row, _queryIndex: index })))
    )));
    const rows = rowGroups.flat();
    const scopedRows = dedupeVectorRows(rows)
      .filter((row) => scopedSourceIds.includes(String(row.source_id || "")));
    return scopedRows.map((row, index) => {
      const source = (options.sourceRecords || []).find((item) => String(item.id || "") === String(row.source_id || ""));
      const hasExternalUrl = /^https?:\/\//i.test(String(row.metadata?.url || row.metadata?.sourceUrl || row.metadata?.href || ""));
      const isArchivedPublicPage = /(?:^|\/)public-pages\//i.test(String(row.metadata?.markdownPath || ""));
      const hasKnownExternalSource = Boolean(source) && !isGeneratedResearchSource(source);
      return {
      id: row.id || `vector-${index + 1}`,
      entryTitle: row.company_name || entry?.title || "全库资料",
      sourceId: row.source_id || "",
      sourceTitle: `${row.source_title || row.source_id || row.company_name || "来源"} · ${row.trust_priority || "chunk"}`,
      url: row.metadata?.url || row.metadata?.sourceUrl || row.metadata?.href || "",
      markdownPath: row.metadata?.markdownPath || "",
      retrievalMethod: "vector",
      sourceType: inferVectorSourceType(row),
      externalEvidence: hasExternalUrl || isArchivedPublicPage || hasKnownExternalSource,
      documentId: row.document_id || "",
      fusionKey: buildSourceDocumentFusionKey(
        row.source_id,
        row.metadata?.markdownPath || row.document_id || row.id
      ),
      text: String(row.content || "").slice(0, 2200),
      score: Number(row.score || 0) + 10 - Number(row._queryIndex || 0) * 0.01
      };
    }).slice(0, entry ? 14 : 16);
  } catch (error) {
    await options.audit.record("qa.vector_retrieve.failure", {
      actor: "QA",
      entryId: entry?.id || "",
      question,
      reason: error.message
    });
    return [];
  }
}

function buildQaSearchQueries(question, entry = null, expandedQueries = []) {
  const base = String(question || "").trim();
  const title = String(entry?.title || "").trim();
  const queries = new Set([base, [title, base].filter(Boolean).join(" ")]);
  for (const query of expandedQueries || []) {
    const value = String(query || "").trim();
    if (!value) continue;
    queries.add(value);
    queries.add([title, value].filter(Boolean).join(" "));
  }
  const text = base.toLowerCase();
  if (/董事|董監|董监|高管|管理層|管理层/.test(text)) {
    queries.add([title, "董事及高级管理层 执行董事 非执行董事 独立非执行董事 姓名 年龄 职位"].filter(Boolean).join(" "));
    queries.add([title, "董事及高級管理層 執行董事 非執行董事 獨立非執行董事 姓名 年齡 職位"].filter(Boolean).join(" "));
  }
  if (/投资|投資|投资人|投資人|投资者|投資者|融资|融資|最早|首次|pre-?a|a轮|a輪|编纂前|編纂前/.test(text)) {
    queries.add([title, "编纂前投资者名称 首次投资日期 A轮融资 投资者 名称 代价 融资前估值"].filter(Boolean).join(" "));
    queries.add([title, "編纂前投資者名稱 首次投資日期 A輪融資 投資者 名稱 代價 融資前估值"].filter(Boolean).join(" "));
  }
  if (/股东|股東|持股|股份/.test(text)) {
    queries.add([title, "主要股东 股东姓名 持股 股份数目 持股比例"].filter(Boolean).join(" "));
    queries.add([title, "主要股東 股東姓名 持股 股份數目 持股比例"].filter(Boolean).join(" "));
  }
  if (/客户|客戶|供应商|供應商/.test(text)) {
    queries.add([title, "客户 供应商 五大客户 五大供应商 集中度 销售金额 采购金额"].filter(Boolean).join(" "));
    queries.add([title, "客戶 供應商 五大客戶 五大供應商 集中度 銷售金額 採購金額"].filter(Boolean).join(" "));
  }
  return Array.from(queries).map((query) => query.trim()).filter(Boolean).slice(0, 16);
}

function normalizeRetrievalQueries(question, queries = []) {
  const output = [];
  const seen = new Set();
  for (const query of [question, ...(Array.isArray(queries) ? queries : [])]) {
    const value = String(query || "").trim();
    const key = normalizeQueryKey(value);
    if (!value || !key || seen.has(key)) continue;
    seen.add(key);
    output.push(value);
  }
  return output;
}

function dedupeVectorRows(rows = []) {
  const seen = new Set();
  return rows
    .sort((a, b) => (Number(b.score || 0) - Number(a.score || 0)) || (Number(a._queryIndex || 0) - Number(b._queryIndex || 0)))
    .filter((row) => {
      const key = [row.id || "", row.source_id || "", String(row.content || "").slice(0, 120)].join("|");
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

module.exports = {
  buildVectorContexts,
  normalizeRetrievalQueries
};
