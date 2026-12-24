"use strict";

const { getIndustryResearchProfile } = require("../../financing-analysis/public.js");

function buildIndustryResearchNarrative(blocks = [], cleanText = defaultCleanText) {
  const industryHeadings = new Set(getIndustryResearchProfile({ cadence: "weekly", variant: "ai" }).headings);
  const capitalFlowHeadings = new Set(getIndustryResearchProfile({ cadence: "weekly", variant: "compare" }).headings);
  const sections = [];
  let current = null;
  const flush = () => {
    if (!current) return;
    current.text = current.parts.join(" ").replace(/\s+/gu, " ").trim().slice(0, 2400);
    delete current.parts;
    if (current.text) sections.push(current);
  };
  for (const block of blocks) {
    if (block.type === "heading" && block.level === 1) {
      flush();
      const heading = cleanText(block.text);
      const mode = industryHeadings.has(heading)
        ? "industry_research"
        : capitalFlowHeadings.has(heading) ? "capital_flow" : "";
      current = mode ? { heading, mode, parts: [] } : null;
      continue;
    }
    if (!current || ["blank", "rule", "pagebreak"].includes(block.type)) continue;
    if (block.type === "table") {
      current.parts.push(...(block.rows || []).slice(0, 8).map((row) => row.map(cleanText).filter(Boolean).join(" | ")));
      continue;
    }
    const text = cleanText(block.text);
    if (text) current.parts.push(text);
  }
  flush();
  return {
    version: 1,
    mode: sections[0]?.mode || "",
    sections: sections.map(({ heading, text }) => ({ heading, text })),
    coreConclusion: sections[0]?.text || ""
  };
}

function defaultCleanText(value = "") {
  return String(value || "").replace(/\s+/gu, " ").trim();
}

module.exports = { buildIndustryResearchNarrative };
