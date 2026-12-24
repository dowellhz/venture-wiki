"use strict";

function createSearchSummaryMaterialBuilder({
  hasSearchHint,
  noEvidenceText
}) {
  return function buildSearchSummaryMaterialText(companyName, pages) {
    const snippets = (pages || [])
      .filter((page) => hasSearchHint(page))
      .slice(0, 8)
      .map((page, index) => [
        `来源${index + 1}：${page.title || page.url || "搜索结果"}`,
        `搜索摘要：${page.searchSummary || page.searchSnippet || ""}`
      ].filter(Boolean).join("\n"))
      .join("\n\n");
    if (!snippets) {
      return `公司名称：${companyName}\n\n系统已找到候选 URL，但未获得可直接引用的网页正文。请只生成待补充的条目框架，各栏目写“${noEvidenceText}”。`;
    }
    return [
      `公司名称：${companyName}`,
      "以下是搜索引擎返回的标题和摘要片段，仅作为待核验线索。可以用于生成待更新内容，但不得当作已发布事实；发布更新前需要人工打开结构化来源 URL 核验或补充可解析材料。",
      snippets
    ].join("\n\n");
  };
}

module.exports = { createSearchSummaryMaterialBuilder };
