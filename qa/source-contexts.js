const fs = require("fs");
const path = require("path");
const { buildSourceDocumentFusionKey } = require("./context-rank-fusion.js");
const {
  isGeneratedResearchSource,
  requiresExternalEvidence
} = require("./citation-provenance-policy.js");
const { firstSourceUrl, inferSourceRecordType } = require("./retrieval-strategy.js");

function buildSourceKeywordContexts(entry, state, question, sourceIds, options = {}) {
  const keywords = options.keywords || Array.from(new Set([...buildArchiveKeywords(question), ...(options.strategy?.keywords || [])])).slice(0, 64);
  if (!keywords.length || !sourceIds.length) return [];
  const contexts = [];
  for (const sourceId of sourceIds) {
    const source = state.sources.find((item) => item.id === sourceId);
    if (!source) continue;
    const generatedResearchSource = isGeneratedResearchSource(source);
    const chunks = [
      { text: source.parsedText, url: generatedResearchSource ? "" : firstSourceUrl(source), documentRef: "uploaded.md", externalEvidence: !generatedResearchSource },
      { text: source.extractedMarkdown, url: generatedResearchSource ? "" : firstSourceUrl(source), documentRef: "uploaded.md", externalEvidence: !generatedResearchSource },
      { text: source.summary, url: generatedResearchSource ? "" : firstSourceUrl(source), documentRef: "source-summary", externalEvidence: !generatedResearchSource },
      ...(source.publicPages || []).map((page, index) => ({
        text: page.rawText || page.rawMarkdown || page.searchSummary || "",
        url: page.url || "",
        documentRef: `public-pages/page-${String(index + 1).padStart(2, "0")}.md`,
        externalEvidence: true
      }))
    ]
      .map((chunk) => ({ ...chunk, text: String(chunk.text || "").trim() }))
      .filter((chunk) => chunk.text)
      .filter((chunk) => !requiresExternalEvidence(options.strategy) || chunk.externalEvidence);
    for (const chunk of chunks) {
      const snippet = bestKeywordSnippet(chunk.text, keywords);
      if (!snippet) continue;
      contexts.push({
        id: (options.idPrefix || "source-keyword") + "-" + sourceId + "-" + (contexts.length + 1),
        entryTitle: entry.title,
        sourceId,
        sourceTitle: (source.title || sourceId) + " · " + (options.sourceTitleSuffix || "全文关键词"),
        url: chunk.url || (chunk.externalEvidence ? firstSourceUrl(source) : ""),
        retrievalMethod: options.idPrefix?.startsWith("section-source") ? "section" : (options.idPrefix?.startsWith("second-pass") ? "secondPass" : "sourceKeyword"),
        sourceType: inferSourceRecordType(source),
        externalEvidence: chunk.externalEvidence,
        fusionKey: buildSourceDocumentFusionKey(sourceId, chunk.documentRef),
        text: snippet,
        score: (options.scoreBase || 28) + scoreArchiveSnippet(snippet, keywords)
      });
      break;
    }
  }
  return contexts.sort((a, b) => b.score - a.score).slice(0, options.maxContexts || 6);
}

function buildArchiveKeywordContexts(entry, state, question, sourceIds, strategy = {}) {
  const keywords = Array.from(new Set([...buildArchiveKeywords(question), ...(strategy.keywords || [])])).slice(0, 64);
  if (!keywords.length || !sourceIds.length) return [];
  const contexts = [];
  for (const sourceId of sourceIds) {
    const source = state.sources.find((item) => item.id === sourceId);
    const files = findArchivedTextFiles(entry.title, sourceId);
    for (const filePath of files) {
      const text = readSmallTextFile(filePath);
      if (!text) continue;
      const snippet = bestKeywordSnippet(text, keywords);
      if (!snippet) continue;
      contexts.push({
        id: `archive-${sourceId}-${contexts.length + 1}`,
        entryTitle: entry.title,
        sourceId,
        sourceTitle: `${source?.title || sourceId} · 归档原文`,
        url: isGeneratedResearchSource(source) ? "" : firstSourceUrl(source),
        markdownPath: filePath,
        retrievalMethod: "archive",
        sourceType: "archive",
        externalEvidence: !isGeneratedResearchSource(source),
        fusionKey: buildSourceDocumentFusionKey(sourceId, filePath),
        text: snippet,
        score: 25 + scoreArchiveSnippet(snippet, keywords)
      });
    }
  }
  return contexts.sort((a, b) => b.score - a.score).slice(0, 6);
}

function buildArchiveKeywords(question) {
  const text = String(question || "").toLowerCase();
  const keywords = new Set();
  for (const token of String(question || "").split(/[\s,，。?？:：;；、]+/).map((item) => item.trim()).filter((item) => item.length >= 2)) {
    keywords.add(token);
  }
  if (/董事|董監|董监|高管|管理層|管理层/.test(text)) {
    ["董事及高級管理層", "董事及高级管理层", "董事", "執行董事", "执行董事", "非執行董事", "非执行董事", "獨立非執行董事", "独立非执行董事", "高級管理層", "高级管理层"].forEach((item) => keywords.add(item));
  }
  if (/股东|股東|持股|股份/.test(text)) {
    ["股東", "股东", "持股", "股份", "主要股東", "主要股东", "控股股東", "控股股东"].forEach((item) => keywords.add(item));
  }
  if (/投资|投資|投资人|投資人|投资者|投資者|融资|融資|最早|首次|pre-?a|a轮|a輪|编纂前|編纂前/.test(text)) {
    ["[編纂]前投資者名稱", "[编纂]前投资者名称", "首次投資日期", "首次投资日期", "A輪融資", "A轮融资", "Pre-A", "投資者名稱", "投资者名称", "早期機構投資者", "早期机构投资者", "Redpoint", "QIMING", "NEA", "D+輪融資", "D+轮融资"].forEach((item) => keywords.add(item));
  }
  if (/客户|客戶|供应商|供應商/.test(text)) {
    ["客戶", "客户", "供應商", "供应商", "五大客戶", "五大客户", "五大供應商", "五大供应商"].forEach((item) => keywords.add(item));
  }
  return Array.from(keywords).slice(0, 32);
}

function scoreArchiveSnippet(snippet, keywords = []) {
  const text = String(snippet || "");
  const keywordHits = keywords.reduce((sum, item) => sum + (text.includes(item) ? 1 : 0), 0);
  const roleHits = (text.match(/執行董事|执行董事|非執行董事|非执行董事|獨立非執行董事|独立非执行董事|A輪融資|A轮融资|B輪融資|B轮融资|C輪融資|C轮融资|D輪融資|D轮融资|D\+輪融資|D\+轮融资/g) || []).length;
  const personHits = (text.match(/[\u4e00-\u9fa5]{1,4}(?:先生|女士)/g) || []).length;
  const tableHint = /下表載列本公司董事|下表载列本公司董事|姓名\s+年齡|姓名\s+年龄|首次投資日期|首次投资日期|\[編纂\]前投資者名稱|\[编纂\]前投资者名称|A輪融資|A轮融资/.test(text) ? 30 : 0;
  const uploadedHint = /uploaded\.(?:txt|md)$/.test(text) ? 2 : 0;
  return keywordHits * 5 + roleHits * 10 + Math.min(personHits, 12) * 4 + tableHint + uploadedHint;
}

function findArchivedTextFiles(entryTitle, sourceId) {
  const root = path.join(process.cwd(), "data", "materials");
  const output = [];
  const companyDirs = [path.join(root, sanitizePathSegment(entryTitle))];
  for (const companyDir of companyDirs) {
    if (!fs.existsSync(companyDir)) continue;
    for (const dateDir of safeReadDir(companyDir)) {
      const sourceDir = path.join(companyDir, dateDir, sourceId);
      if (!fs.existsSync(sourceDir)) continue;
      for (const name of ["uploaded.txt", "uploaded.md", "cleaned.txt", "cleaned.md"]) {
        const filePath = path.join(sourceDir, name);
        if (fs.existsSync(filePath)) output.push(filePath);
      }
    }
  }
  return output;
}

function sanitizePathSegment(value) {
  return String(value || "").replace(/[\/:*?"<>|]/g, "_").trim();
}

function safeReadDir(dir) {
  try { return fs.readdirSync(dir); } catch { return []; }
}

function readSmallTextFile(filePath) {
  let fd;
  try {
    fd = fs.openSync(filePath, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK | fs.constants.O_NOFOLLOW);
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > 20 * 1024 * 1024) return "";
    return fs.readFileSync(fd, "utf8");
  } catch {
    return "";
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function bestKeywordSnippet(text, keywords) {
  const value = String(text || "");
  let best = null;
  for (const keyword of keywords) {
    let index = value.indexOf(keyword);
    while (index >= 0) {
      const start = Math.max(0, index - 180);
      const end = Math.min(value.length, index + 4200);
      const snippet = value.slice(start, end);
      const keywordHits = keywords.reduce((sum, item) => sum + (snippet.includes(item) ? 1 : 0), 0);
      const roleHits = (snippet.match(/執行董事|执行董事|非執行董事|非执行董事|獨立非執行董事|独立非执行董事/g) || []).length;
      const investmentHits = (snippet.match(/A輪融資|A轮融资|B輪融資|B轮融资|C輪融資|C轮融资|D輪融資|D轮融资|D\+輪融資|D\+轮融资|首次投資日期|首次投资日期|\[編纂\]前投資者名稱|\[编纂\]前投资者名称|早期機構投資者|早期机构投资者/g) || []).length;
      const personHits = (snippet.match(/[\u4e00-\u9fa5]{1,4}(?:先生|女士)/g) || []).length;
      const tableHint = /下表載列本公司董事|下表载列本公司董事|姓名\s+年齡|姓名\s+年龄/.test(snippet) ? 20 : 0;
      const investmentTableHint = /首次投資日期|首次投资日期|\[編纂\]前投資者名稱|\[编纂\]前投资者名称|A輪融資|A轮融资/.test(snippet) ? 40 : 0;
      const score = keywordHits * 5 + roleHits * 8 + investmentHits * 12 + Math.min(personHits, 10) * 3 + tableHint + investmentTableHint;
      if (!best || score > best.score) best = { score, start, end };
      index = value.indexOf(keyword, index + keyword.length);
    }
  }
  if (!best) return "";
  return value.slice(best.start, best.end).replace(/\n{3,}/g, "\n\n").trim();
}

module.exports = {
  buildArchiveKeywordContexts,
  buildArchiveKeywords,
  buildSourceKeywordContexts
};
