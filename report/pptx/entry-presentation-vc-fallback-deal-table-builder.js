"use strict";

function mergeFallbackFinancingCompanySlides(candidates = [], options = {}) {
  const maximumRows = Math.max(2, Math.min(5, Number(options.maximumRows) || 5));
  const groups = collectCompanyGroups(candidates);
  const replacements = new Map();
  const consumed = new Set();
  for (const group of groups.values()) {
    if (group.items.length < 2) continue;
    const tables = buildCompanyTables(group, maximumRows);
    replacements.set(group.items[0].index, tables);
    group.items.forEach((item) => consumed.add(item.index));
  }
  return candidates.flatMap((slide, index) => {
    if (replacements.has(index)) return replacements.get(index);
    return consumed.has(index) ? [] : [slide];
  });
}

function collectCompanyGroups(candidates) {
  const groups = new Map();
  candidates.forEach((slide, index) => {
    const section = financingCompanySection(slide);
    if (!section) return;
    const group = groups.get(section.id) || { ...section, items: [] };
    group.items.push({ index, slide, row: financingCompanyRow(slide) });
    groups.set(section.id, group);
  });
  return groups;
}

function financingCompanySection(slide = {}) {
  if (slide.kind !== "bullets") return null;
  const sectionTitle = String(slide.sectionTitle || "").trim();
  if (/^中国医疗融资公司$/.test(sectionTitle)) {
    return { id: "china", title: "中国融资交易概览", kicker: "CHINA DEALS", colorRole: "china", sectionTitle };
  }
  if (/^海外医疗融资公司$/.test(sectionTitle)) {
    return { id: "overseas", title: "海外融资交易概览", kicker: "OVERSEAS DEALS", colorRole: "overseas", sectionTitle };
  }
  return null;
}

function financingCompanyRow(slide = {}) {
  const bullets = (slide.bullets || []).map((value) => String(value || "").trim()).filter(Boolean);
  return [
    compactCell(companyFromTitle(slide.title || slide.baseTitle), 28),
    compactCell(labelledBulletValue(bullets, "轮次") || "-", 18),
    compactCell(labelledBulletValue(bullets, "金额") || "未披露", 26),
    compactCell(labelledBulletValue(bullets, "投资方") || "未披露", 44)
  ];
}

function companyFromTitle(value = "") {
  return String(value || "")
    .replace(/^\s*\d+[.、]\s*/, "")
    .split(/\s*(?:——|—|–|--+)\s*/u)[0]
    .trim() || "未命名公司";
}

function labelledBulletValue(bullets, label) {
  const prefix = new RegExp(`^${label}\\s*[：:]\\s*`);
  const value = bullets.find((bullet) => prefix.test(bullet));
  return value ? value.replace(prefix, "").trim() : "";
}

function compactCell(value, maximum) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return text.length > maximum ? `${text.slice(0, maximum - 1)}…` : text;
}

function buildCompanyTables(group, maximumRows) {
  const rows = group.items.map((item) => item.row);
  return balancedRowPages(rows, maximumRows).map((chunk, page) => ({
      kind: "table",
      baseTitle: group.title,
      title: page ? `${group.title}（续）` : group.title,
      kicker: group.kicker,
      sectionTitle: group.sectionTitle,
      role: "deal",
      colorRole: group.colorRole,
      headers: ["公司", "轮次", "金额", "投资方"],
      rows: chunk,
      visualGroupId: "deal-flow",
      continuation: page > 0,
      layoutIntent: {
        family: "table-dominant",
        density: "normal",
        emphasis: "comparison",
        groupId: "deal-flow",
        continuation: page > 0
      }
    }));
}

function balancedRowPages(rows, maximumRows) {
  const pageCount = Math.max(1, Math.ceil(rows.length / maximumRows));
  const baseSize = Math.floor(rows.length / pageCount);
  const remainder = rows.length % pageCount;
  const pages = [];
  let offset = 0;
  for (let index = 0; index < pageCount; index += 1) {
    const size = baseSize + (index < remainder ? 1 : 0);
    pages.push(rows.slice(offset, offset + size));
    offset += size;
  }
  return pages;
}

module.exports = {
  balancedRowPages,
  financingCompanyRow,
  mergeFallbackFinancingCompanySlides
};
