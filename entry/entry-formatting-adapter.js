(function initEntryFormattingAdapter(global) {
  const EMPTY_SECTION_PLACEHOLDER = "暂无可确认内容";

  function formatEntrySection({ title, body, entry, formatters }) {
    const name = String(title || "").trim();
    const renderer = resolveRenderers(formatters);
    const normalizedBody = normalizeDisplayBody(body);
    if (name === "财务与经营数据") {
      const structured = entry?.formattedSections?.财务与经营数据;
      if (structured && typeof renderer.financialStructure === "function") {
        return renderStructuredSection(name, structured, renderer.financialStructure, renderer.visualization);
      }
      if (!normalizedBody) return renderEmptySection();
      if (typeof renderer.financial === "function") return renderer.financial(normalizedBody);
      if (hasMarkdownTable(normalizedBody)) return renderMarkdownOrFallback(normalizedBody, renderer);
    }
    if (name === "经营进展" && typeof renderer.richText === "function") {
      const progressText = formatOperatingProgressText(normalizedBody);
      return progressText ? renderer.richText(progressText, {
        preserveLineBreaks: true,
        preferBulletList: entry?.type === "公司"
      }) : renderEmptySection();
    }
    if (/^(融资历史|投资历史|本轮融资)$/.test(name)) {
      const structured = entry?.formattedSections?.[name === "投资历史" ? "融资历史" : name];
      if (structured && typeof renderer.financingStructure === "function") {
        return renderStructuredSection(name, structured, renderer.financingStructure, renderer.visualization);
      }
      if (typeof renderer.financing !== "function") return escapeFallback(body);
      const fallback = buildFinancingHistoryFromEntryData(entry);
      const text = (!normalizedBody || isMissingSectionText(normalizedBody)) && fallback ? fallback : normalizedBody;
      return text ? renderer.financing(text) : renderEmptySection();
    }
    const displayBody = name === "财务与经营数据" ? normalizedBody : formatOperatingProgressText(normalizedBody);
    if (!displayBody) return renderEmptySection();
    if (hasMarkdownTable(displayBody)) return renderMarkdownOrFallback(displayBody, renderer);
    return typeof renderer.richText === "function" ? renderer.richText(displayBody, {
      preserveLineBreaks: isLineBasedSection(title) || displayBody !== body,
      preferBulletList: entry?.type === "公司"
    }) : escapeFallback(displayBody);
  }

  function resolveRenderers(formatters = {}) {
    return {
      richText: formatters?.formatRichText || global.WikiFormatters?.formatRichText,
      markdown: formatters?.formatMarkdownDocument || global.WikiFormatters?.formatMarkdownDocument || global.WikiMarkdownRenderer?.renderMarkdownDocument,
      financial: formatters?.formatFinancialDataText || global.WikiFormatters?.formatFinancialDataText,
      financialStructure: formatters?.formatFinancialDataStructure || global.WikiFormatters?.formatFinancialDataStructure,
      financingStructure: formatters?.formatFinancingDataStructure || global.WikiFormatters?.formatFinancingDataStructure,
      financing: formatters?.formatFinancingHistoryText || global.WikiFormatters?.formatFinancingHistoryText,
      visualization: formatters?.formatStructuredContentCharts
    };
  }

  function renderStructuredSection(title, structured, formatStructure, formatVisualization) {
    const tableHtml = formatStructure(structured);
    if (!tableHtml || typeof formatVisualization !== "function") return tableHtml;
    const chartHtml = formatVisualization(title, structured);
    return `${chartHtml || ""}${tableHtml}`;
  }

  function renderMarkdownOrFallback(text, renderer) {
    if (typeof renderer.markdown === "function") return renderer.markdown(text);
    if (typeof renderer.richText === "function") return renderer.richText(text);
    return escapeFallback(text);
  }

  function hasMarkdownTable(text) {
    return /\n?\s*\|.+\|\s*\n\s*\|[\s:|-]+\|\s*(?:\n|$)/.test(String(text || ""));
  }

  function isLineBasedSection(title) {
    return /^(融资历史|投资历史)$/.test(String(title || "").trim());
  }

  function isMissingSectionText(text) {
    return /^(?:当前来源未找到|需补充材料|需人工核验|暂无|未提供|未披露)/.test(String(text || "").trim());
  }

  function normalizeDisplayBody(text) {
    const value = String(text || "").trim();
    if (!value || isMissingSectionText(value)) return "";
    return value;
  }

  function renderEmptySection() {
    return `<div class="empty compact-empty">${escapeFallback(EMPTY_SECTION_PLACEHOLDER)}</div>`;
  }

  function formatOperatingProgressText(text) {
    const value = String(text || "").trim();
    if (!value) return "";
    const lines = value
      .replace(/\s*\|\|\s*/g, "\n")
      .split(/\n+/)
      .map((line) => line.trim())
      .filter(Boolean);
    const output = [];
    let headers = null;
    for (const line of lines) {
      if (!line.includes("|")) {
        output.push(stripLoosePipes(line));
        continue;
      }
      const cells = parsePipeCells(line);
      if (!cells.length) continue;
      if (isMarkdownSeparatorRow(cells)) continue;
      if (!headers && cells.some((cell) => /年份|年度|营收|收入|净利润|增幅|增长/.test(cell))) {
        headers = cells;
        continue;
      }
      output.push(formatProgressCells(cells, headers));
    }
    return output.map(stripLoosePipes).filter(Boolean).join("\n");
  }

  function parsePipeCells(line) {
    return String(line || "")
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map((cell) => cell.trim())
      .filter(Boolean);
  }

  function isMarkdownSeparatorRow(cells) {
    return cells.length > 0 && cells.every((cell) => /^:?-{2,}:?$/.test(cell));
  }

  function formatProgressCells(cells, headers) {
    const yearIndex = headers ? headers.findIndex((header) => /年份|年度/.test(header)) : 0;
    const year = cells[yearIndex >= 0 ? yearIndex : 0] || "";
    const parts = cells.map((cell, index) => {
      if (!cell || /^[-—]$/.test(cell) || index === yearIndex) return "";
      const label = headers?.[index] ? headers[index].replace(/\s+/g, "") : "";
      return label ? label + cell : cell;
    }).filter(Boolean);
    if (year && parts.length) return year + "：" + parts.join("；") + "。";
    return [year, ...parts].filter(Boolean).join("；");
  }

  function stripLoosePipes(text) {
    return String(text || "")
      .replace(/\s*\|\s*/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function buildFinancingHistoryFromEntryData(entry) {
    const rounds = entry?.companyIntroData?.financing?.rounds;
    if (!Array.isArray(rounds) || !rounds.length) return "";
    return rounds
      .map(formatFinancingRound)
      .filter(Boolean)
      .join("\n\n");
  }

  function formatFinancingRound(round) {
    const date = String(round?.date || round?.time || round?.时间 || "").trim();
    const stage = String(round?.round || round?.stage || round?.轮次 || "").trim();
    const amount = String(round?.amount || round?.金额 || "").trim();
    const investors = String(round?.investors || round?.investor || round?.投资方 || "").trim();
    const valuation = String(round?.valuation || round?.估值 || "").trim().replace(/^(?:投前估值|投后估值|估值)[:：]?/, "");
    const combined = [date, stage, amount, investors, valuation].join(" ");
    if (!date || date.length > 24 || !stage || /当前来源未找到|需补充材料|人工核验|暂无|未提供|未披露/.test(combined)) return "";
    return [
      date,
      stage,
      amount ? `金额：${amount}` : "",
      investors ? `投资方：${investors}` : "",
      valuation ? `估值：${valuation}` : ""
    ].filter(Boolean).join("｜");
  }

  function escapeFallback(text) {
    return `<p>${String(text || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")}</p>`;
  }

  global.WikiEntryFormatting = {
    formatEntrySection,
    isLineBasedSection,
    isMissingSectionText,
    buildFinancingHistoryFromEntryData,
    formatOperatingProgressText
  };
})(window);
