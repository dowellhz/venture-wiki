"use strict";

const TECHNICAL_PAGE_GROUPS = [
  { name: "overview", limit: 2, pattern: /abstract|introduction|contribution|摘要|引言|贡献/i },
  { name: "method", limit: 3, pattern: /method|approach|model|architecture|algorithm|training|inference|方法|架构|模型|算法|训练|推理/i },
  { name: "formal", limit: 3, pattern: /theorem|lemma|proof|definition|calculus|invariant|定理|引理|证明|定义|演算|不变量/i },
  { name: "validation", limit: 3, pattern: /experiment|evaluation|benchmark|result|baseline|ablation|case study|实验|评测|基准|结果|对照|消融|案例/i },
  { name: "implementation", limit: 2, pattern: /implementation|system|runtime|algorithm|工程|实现|系统|运行时/i },
  { name: "boundary", limit: 2, pattern: /limitation|discussion|threats to validity|future work|boundary|局限|限制|讨论|有效性威胁|未来工作|边界/i },
  { name: "conclusion", limit: 1, pattern: /conclusion|结论/i }
];

function selectEvidencePages(pages = [], { maxPages = 14 } = {}) {
  const normalized = Array.isArray(pages) ? pages.filter((page) => page && String(page.text || "").trim()) : [];
  const selected = [];
  const seen = new Set();
  const contentPages = normalized.filter((page) => !isReferenceDominatedPage(page));

  addPages(selected, seen, contentPages.slice(0, 2), 2);
  addPages(selected, seen, contentPages.slice(-1), 1);
  const rankedGroups = TECHNICAL_PAGE_GROUPS.map((group) => ({
    ...group,
    matches: contentPages
      .filter((page) => group.pattern.test(String(page.text || "")))
      .sort((left, right) => scorePage(right, group.pattern) - scorePage(left, group.pattern))
  }));
  for (const group of rankedGroups) addPages(selected, seen, group.matches, 1);
  for (const group of rankedGroups) {
    addPages(selected, seen, group.matches, Math.max(group.limit - 1, 0));
  }
  addPages(selected, seen, contentPages, maxPages);
  return selected
    .slice(0, maxPages)
    .sort((left, right) => (Number(left.page || 0) || 0) - (Number(right.page || 0) || 0));
}

function isReferenceDominatedPage(page) {
  const text = String(page?.text || "");
  if (/^\s*(?:references|参考文献)\s*$/imu.test(text)) return true;
  const lines = text.split(/\n/).map((line) => line.trim()).filter(Boolean);
  if (!lines.length) return false;
  const citationLines = lines.filter((line) => /^(?:\[\d{1,3}\]|\d{1,3}\.)\s+/u.test(line)).length;
  return citationLines >= 4 && citationLines / lines.length >= 0.18;
}

function scorePage(page, pattern) {
  const text = String(page?.text || "");
  const flags = pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`;
  const occurrences = Array.from(text.matchAll(new RegExp(pattern.source, flags))).length;
  const headingPattern = new RegExp(
    `^\\s*(?:\\d+(?:\\.\\d+)*[.)]?\\s*)?(?:${pattern.source})\\s*$`,
    flags.includes("m") ? flags : `${flags}m`
  );
  const headingMatches = Array.from(text.matchAll(headingPattern)).length;
  const contentLength = Math.min(text.replace(/\.{3,}/g, "").length, 4000) / 4000;
  return headingMatches * 100 + occurrences * 10 + contentLength;
}

function addPages(selected, seen, candidates, limit) {
  if (limit <= 0) return;
  let added = 0;
  for (const page of candidates) {
    const key = String(page.page || selected.length + 1);
    if (seen.has(key)) continue;
    seen.add(key);
    selected.push(page);
    added += 1;
    if (added >= limit) break;
  }
}

module.exports = {
  selectEvidencePages
};
