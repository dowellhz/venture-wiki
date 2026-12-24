(function initWikiEntryContentRenderer(global) {
  function create(deps = {}) {
    const {
      documentRef = global.document,
      nodeFilter = global.NodeFilter,
      entrySharedModel,
      getEntrySourceRows = () => [],
      dedupeEntrySourceRows = (_entry, rows = []) => rows,
      sourceReferenceCode = () => "",
      sourceRowAnchor = (code) => `source-${code}`,
      formatIntroParagraphs = (value) => String(value || ""),
      formatRichText = (value) => String(value || ""),
      formatMarkdownDocument = null,
      formatFinancialDataText = null,
      formatFinancialDataStructure = null,
      formatFinancingHistoryText = null,
      formatStructuredContentCharts = null,
      formatFinancingGrowthCharts = global.WikiEntryContentChartView?.renderFinancingGrowthCharts,
      formatFinancingReportCharts = global.WikiEntryContentChartView?.renderFinancingReportCharts,
      markdownRenderer = global.WikiMarkdownRenderer,
      entryFormatting = global.WikiEntryFormatting
    } = deps;

    function renderEntryMainBody(entry, bodyOverride = null) {
      const body = entrySharedModel.normalizeResearchReportBody(
        entry,
        stripDisplaySourceMarkers(bodyOverride == null ? (entry?.companyIntro || "") : bodyOverride)
      );
      if (entry?.type !== "公司") {
        const isMarkdownReport = entrySharedModel.isMarkdownReportEntry
          ? entrySharedModel.isMarkdownReportEntry(entry)
          : entry?.renderMode === "markdown";
        const markdownClass = isMarkdownReport ? " research-report-markdown" : "";
        const html = markdownRenderer?.renderMarkdownDocument
          ? markdownRenderer.renderMarkdownDocument(body)
          : (formatMarkdownDocument ? formatMarkdownDocument(body) : formatRichText(body));
        const cleanedHtml = isMarkdownReport ? unlinkStockCodeAnchors(html) : html;
        const enrichedHtml = isMarkdownReport ? linkMarkdownReportCitations(cleanedHtml, entry) : cleanedHtml;
        const growthCharts = isMarkdownReport && typeof formatFinancingGrowthCharts === "function"
          ? formatFinancingGrowthCharts(entry?.financingGrowth, { escapeHtml: entryFormatting?.escapeHtml })
          : "";
        const reportCharts = isMarkdownReport && typeof formatFinancingReportCharts === "function"
          ? formatFinancingReportCharts(entry?.reportCharts, { escapeHtml: entryFormatting?.escapeHtml })
          : "";
        const paperSummary = isMarkdownReport ? renderPaperInterpretationSummary(entry) : "";
        return `<div class="rich-text compact-rich-text wiki-markdown-body${markdownClass}">${paperSummary}${reportCharts}${growthCharts}${enrichedHtml}</div>`;
      }
      return `<div class="wiki-lead">${formatIntroParagraphs(body)}</div>`;
    }

    function renderPaperInterpretationSummary(entry = {}) {
      const isPaperAnalysis = entry.researchTemplate === "paper_analysis"
        || entry.data?.contentType === "paper_analysis";
      if (!isPaperAnalysis) return "";
      const snapshot = entry.data?.interpretation || entry.researchPlan?.interpretation;
      if (!snapshot || typeof snapshot !== "object") return "";
      const escapeHtml = entryFormatting?.escapeHtml || escapeMarkup;
      const paperType = escapeHtml(snapshot.paperType || "待分类");
      const claimCount = Math.max(0, Number(snapshot.claims?.length || 0) || 0);
      const evidenceTypes = Array.isArray(snapshot.evidenceTypes)
        ? snapshot.evidenceTypes.map((item) => String(item || "").trim()).filter(Boolean)
        : [];
      const evidenceHtml = evidenceTypes.length
        ? evidenceTypes.map((item) => `<span class="paper-interpretation-evidence-chip">${escapeHtml(item)}</span>`).join("")
        : '<span class="paper-interpretation-evidence-empty">尚未形成结构化证据</span>';
      return [
        '<section class="paper-interpretation-summary" aria-label="论文解读证据概览">',
        '<div class="paper-interpretation-summary-item"><span>论文类型</span>',
        `<strong>${paperType}</strong></div>`,
        '<div class="paper-interpretation-summary-item"><span>关键结论</span>',
        `<strong>${claimCount} 条</strong></div>`,
        `<div class="paper-interpretation-summary-evidence"><span>证据构成</span><div>${evidenceHtml}</div></div>`,
        '</section>'
      ].join("");
    }

    function linkMarkdownReportCitations(html, entry) {
      const rows = dedupeEntrySourceRows(entry, getEntrySourceRows(entry).filter((row) => row.ref));
      if (!rows.length || !/\[\d+]/.test(String(html || ""))) return html;
      const template = documentRef.createElement("template");
      template.innerHTML = html;
      const walker = documentRef.createTreeWalker(template.content, nodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          if (!/\[\d+]/.test(node.nodeValue || "")) return nodeFilter.FILTER_REJECT;
          const parent = node.parentElement;
          if (parent?.closest?.("a, code, pre, script, style")) return nodeFilter.FILTER_REJECT;
          return nodeFilter.FILTER_ACCEPT;
        }
      });
      const textNodes = [];
      while (walker.nextNode()) textNodes.push(walker.currentNode);
      textNodes.forEach((node) => {
        const fragment = documentRef.createDocumentFragment();
        const text = node.nodeValue || "";
        let cursor = 0;
        text.replace(/\[(\d+)]/g, (match, rawNumber, offset) => {
          const sourceIndex = Number(rawNumber) - 1;
          const row = rows[sourceIndex];
          if (!row) return match;
          if (offset > cursor) fragment.append(documentRef.createTextNode(text.slice(cursor, offset)));
          const code = sourceReferenceCode(entry, row.source, row.ref);
          const link = documentRef.createElement("a");
          link.className = "report-citation-link";
          link.href = `#${sourceRowAnchor(code)}`;
          link.title = row.ref?.sourceTitle || row.ref?.label || row.source?.title || code;
          link.setAttribute("aria-label", `跳转到引用来源 ${code}`);
          link.textContent = match;
          fragment.append(link);
          cursor = offset + match.length;
          return match;
        });
        if (cursor === 0) return;
        if (cursor < text.length) fragment.append(documentRef.createTextNode(text.slice(cursor)));
        node.replaceWith(fragment);
      });
      return template.innerHTML;
    }

    function unlinkStockCodeAnchors(html) {
      if (!/<a[\s>]/i.test(String(html || ""))) return html;
      const template = documentRef.createElement("template");
      template.innerHTML = html;
      template.content.querySelectorAll("a").forEach((link) => {
        const label = (link.textContent || "").trim();
        const href = String(link.getAttribute("href") || "").trim();
        if (!entrySharedModel.isAutoLinkedStockCode(label, href)) return;
        link.replaceWith(documentRef.createTextNode(label));
      });
      return template.innerHTML;
    }

    function formatEntrySection(title, body, entry = null) {
      const displayBody = stripDisplaySourceMarkers(body);
      if (!entryFormatting?.formatEntrySection) return formatRichText(displayBody);
      return entryFormatting.formatEntrySection({
        title,
        body: displayBody,
        entry,
        formatters: {
          formatRichText,
          formatMarkdownDocument,
          formatFinancialDataText,
          formatFinancialDataStructure,
          formatFinancingHistoryText,
          formatStructuredContentCharts
        }
      });
    }

    function stripDisplaySourceMarkers(value) {
      return String(value || "")
        .replace(/\s*(?:\[(?:S|R)\d+]\s*)+/gi, "")
        .replace(/[ \t]{2,}/g, " ")
        .replace(/\s+([。；;，,、])/g, "$1")
        .trim();
    }

    function escapeMarkup(value) {
      return String(value || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
    }

    return {
      renderEntryMainBody,
      renderPaperInterpretationSummary,
      linkMarkdownReportCitations,
      unlinkStockCodeAnchors,
      formatEntrySection,
      stripDisplaySourceMarkers
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiEntryContentRenderer = api;
})(typeof window !== "undefined" ? window : globalThis);
