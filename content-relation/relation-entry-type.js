"use strict";

function entryDisplayType(entry = {}) {
  const type = String(entry.type || "").trim();
  if (type === "公司" || type === "US公司") return "company";
  if (type === "人物") return "person";
  if (type === "速递") return "brief";
  if (type === "行业" && entry.researchTemplate === "paper_analysis") return "report";
  if (type === "行业") return entry.renderMode === "markdown" ? "report" : "industry";
  return "entry";
}

module.exports = { entryDisplayType };
