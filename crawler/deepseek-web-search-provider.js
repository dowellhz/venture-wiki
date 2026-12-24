const { recordTokenUsage } = require("../shared/token-usage-service.js");
const { executeModelRequest } = require("../ai/public.js");
const { dedupePagesByUrl } = require("./crawler-utils.js");

function createDeepSeekWebSearchProvider({
  appendAuditEvent,
  defaultSearchTimeoutMs,
  resultLimit,
  signalWithTimeout,
  throwIfAborted,
  webSearchApiKey,
  searchHintMatchesCompany,
  fetchImpl = (...args) => fetch(...args)
}) {
  function fetchWebSearchQueries(config, companyName, queries, context = {}) {
    return Promise.allSettled((queries || []).map(async (item) => {
      const result = await fetchDeepSeekWebSearchQuery(config, companyName, item, context);
      return {
        pages: (result.pages || []).map((page) => ({
          ...page,
          intent: `DeepSeek WebSearch/${item.key}`,
          query: item.query,
          section: item.section || item.key || ""
        })),
        answer: result.answer || ""
      };
    }));
  }

  function fetchWebSearchGenericQueries(config, subject, queries, context = {}) {
    return Promise.allSettled((queries || []).map(async (item) => {
      throwIfAborted(context.signal);
      const searchSubject = genericQuerySubject(subject, item);
      context.reportProgress?.({
        stage: "public-enrichment",
        stageIndex: 1,
        message: `正在搜索 DeepSeek WebSearch：${item.key || "公开资料"}`,
        detail: String(item.query || subject || "").slice(0, 500)
      });
      const payload = await postDeepSeekWebSearch(config, {
        operation: "web_search_generic",
        meta: { subject: searchSubject, contextSubject: subject, query: item.query || "" },
        context,
        body: buildGenericDeepSeekPayload(config, searchSubject, item, subject)
      });
      const pages = parseDeepSeekWebSearchGenericPages(payload, item);
      return {
        pages: pages.map((page) => ({
          ...page,
          intent: `DeepSeek WebSearch/${item.key}`,
          query: item.query,
          section: item.section || item.key || ""
        })),
        answer: collectDeepSeekText(payload).slice(0, 4000)
      };
    }));
  }

  async function fetchDeepSeekWebSearchQuery(config = {}, companyName, queryItem, context = {}) {
    throwIfAborted(context.signal);
    context.reportProgress?.({
      stage: "public-enrichment",
      stageIndex: 1,
      message: `正在搜索 DeepSeek WebSearch：${queryItem.key || "公开资料"}`,
      detail: String(queryItem.query || companyName || "").slice(0, 500)
    });
    const payload = await postDeepSeekWebSearch(config, {
      operation: "web_search",
      meta: { companyName, query: queryItem.query || "" },
      context,
      body: buildDeepSeekWebSearchPayload(config, companyName, queryItem)
    });
    const pages = parseDeepSeekWebSearchPages(payload, companyName, queryItem);
    return { pages, answer: collectDeepSeekText(payload).slice(0, 4000) };
  }

  async function postDeepSeekWebSearch(config = {}, { operation, meta, context, body }) {
    const execute = () => requestDeepSeekWebSearch(config, { operation, meta, context, body });
    return context.searchCheckpoint?.run
      ? context.searchCheckpoint.run({ provider: "DeepSeek WebSearch", operation, body }, execute)
      : execute();
  }

  async function requestDeepSeekWebSearch(config = {}, { operation, meta, context, body }) {
    throwIfAborted(context.signal);
    const apiKey = webSearchApiKey(config);
    if (!apiKey) throw new Error("DeepSeek WebSearch API Key 未配置");
    const result = await executeModelRequest({
      config: { ...config, model: body.model }, label: "DeepSeek WebSearch", operation,
      messages: body.messages, extraBody: body, context,
      requestHeaders: { "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
      timeoutMs: defaultSearchTimeoutMs + 8000, maxAttempts: 1,
      signalWithTimeout, appendAuditEvent, fetchImpl, modelRequestUrl: anthropicMessagesUrl,
      recordUsage: recordTokenUsage, auditMeta: meta, usage: { type: "联网检索", meta }
    });
    return result.payload;
  }

  function parseDeepSeekWebSearchPages(payload, companyName, queryItem = {}) {
    const pages = normalizeDeepSeekCandidatePages(payload, queryItem);
    return pages.filter((page) => searchHintMatchesCompany(page, companyName)).slice(0, resultLimit);
  }

  function parseDeepSeekWebSearchGenericPages(payload, queryItem = {}) {
    return normalizeDeepSeekCandidatePages(payload, queryItem).filter((page) => page.url).slice(0, resultLimit);
  }

  return {
    fetchWebSearchGenericQueries,
    fetchWebSearchQueries,
    parseDeepSeekWebSearchGenericPages,
    parseDeepSeekWebSearchPages
  };
}

function buildDeepSeekWebSearchPayload(config = {}, companyName, queryItem = {}) {
  return {
    ...baseDeepSeekPayload(config),
    messages: [{
      role: "user",
      content: [
        `请联网搜索：${queryItem.query}`,
        `目标公司：${companyName}`,
        "只返回和目标公司严格相关的公开网页。",
        "输出 JSON 数组，每项字段为 title,url,snippet。不要输出 Markdown。"
      ].join("\n")
    }]
  };
}

function buildGenericDeepSeekPayload(config = {}, subject, queryItem = {}, contextSubject = "") {
  return {
    ...baseDeepSeekPayload(config),
    messages: [{
      role: "user",
      content: [
        `请联网搜索：${queryItem.query}`,
        `检索主体：${subject}`,
        contextSubject && contextSubject !== subject ? `研究上下文：${contextSubject}` : "",
        "优先满足精确查询并返回与检索主体直接相关的公开网页；研究上下文只用于辅助消歧，不得排除人物官方主页、学术注册库或论文原页。",
        "输出 JSON 数组，每项字段为 title,url,snippet。不要输出 Markdown。"
      ].filter(Boolean).join("\n")
    }]
  };
}

function genericQuerySubject(subject, queryItem = {}) {
  return String(
    queryItem.searchSubject
    || queryItem.personName
    || subject
    || ""
  ).trim();
}

function baseDeepSeekPayload(config = {}) {
  return {
    model: config.model || "deepseek-v4-flash",
    max_tokens: 900,
    tools: [{ type: config.tool || "web_search_20250305", name: "web_search", max_uses: Number(config.maxUses || 1) }]
  };
}

function normalizeDeepSeekCandidatePages(payload, queryItem = {}) {
  const blocks = Array.isArray(payload?.content) ? payload.content : [];
  const candidates = [];
  for (const block of blocks) collectWebSearchCandidates(block).forEach((item) => candidates.push(item));
  const text = collectDeepSeekText(payload);
  parseJsonCandidatesFromText(text).forEach((item) => candidates.push(item));
  extractUrlsFromText(text).forEach((url) => candidates.push({ url, title: "", snippet: "" }));
  return dedupePagesByUrl(candidates.map((item) => ({
    url: item.url,
    title: item.title || item.url || "DeepSeek WebSearch 结果",
    searchSummary: item.snippet || item.content || item.summary || item.title || "",
    rawText: "",
    fullText: false,
    section: queryItem.section || queryItem.key || "",
    crawledAt: new Date().toISOString()
  })));
}

function collectWebSearchCandidates(value) {
  if (!value || typeof value !== "object") return [];
  const results = [];
  const maybeResult = normalizeWebSearchCandidate(value);
  if (maybeResult.url) results.push(maybeResult);
  for (const key of ["content", "results", "citations", "sources", "data"]) {
    const child = value[key];
    if (Array.isArray(child)) child.forEach((item) => results.push(...collectWebSearchCandidates(item)));
    else if (child && typeof child === "object") results.push(...collectWebSearchCandidates(child));
  }
  return results;
}

function normalizeWebSearchCandidate(value) {
  const url = String(value.url || value.source_url || value.link || value.uri || "").trim();
  return {
    url,
    title: String(value.title || value.name || "").trim(),
    snippet: String(value.snippet || value.summary || value.content || value.text || "").trim()
  };
}

function collectDeepSeekText(payload) {
  return (Array.isArray(payload?.content) ? payload.content : [])
    .map((block) => typeof block?.text === "string" ? block.text : "")
    .filter(Boolean)
    .join("\n");
}

function parseJsonCandidatesFromText(text) {
  const value = String(text || "").trim();
  const match = value.match(/\[[\s\S]*\]/);
  if (!match) return [];
  try {
    const parsed = JSON.parse(match[0]);
    return Array.isArray(parsed) ? parsed.map(normalizeWebSearchCandidate).filter((item) => item.url) : [];
  } catch {
    return [];
  }
}

function extractUrlsFromText(text) {
  return Array.from(String(text || "").matchAll(/https?:\/\/[^\s"'<>，。)）\]]+/g)).map((match) => match[0]);
}

function anthropicMessagesUrl(config = {}) {
  const url = String(config.baseUrl || "https://api.deepseek.com/anthropic/v1/messages").replace(/\/+$/, "");
  return /\/messages(?:\?.*)?$/.test(url) ? url : `${url}/messages`;
}

module.exports = {
  anthropicMessagesUrl,
  buildGenericDeepSeekPayload,
  createDeepSeekWebSearchProvider
};
