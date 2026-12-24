const COMPANY_SECTION_ORDER = [
  "公司简介",
  "CEO",
  "创始团队",
  "核心业务",
  "公司定位",
  "产品与服务",
  "技术与产品壁垒",
  "技术与能力",
  "商业模式",
  "市场与行业",
  "竞争格局与差异化",
  "客户与案例",
  "经营进展",
  "财务与经营数据",
  "融资历史",
  "融资与股东",
  "本轮融资",
  "竞争对手",
  "风险与问题",
  "观点"
];

function formatCompanyFullInfo(entry = {}, options = {}) {
  const title = String(entry.title || "未命名公司").trim();
  const lines = [`【${title}】`];
  const status = entry.status && entry.status !== "已发布" ? `（${entry.status}）` : "";
  if (status) lines[0] += status;

  const aliases = normalizeAliases(entry.companyAliases);
  if (aliases.length) lines.push("", `别名：${aliases.join("、")}`);

  const summary = cleanBlock(entry.summary);
  if (summary) lines.push("", "摘要", summary);

  const intro = cleanBlock(entry.companyIntro);
  if (intro) lines.push("", entry.type === "公司" ? "公司介绍" : "正文", intro);

  const sections = entry.sections || {};
  for (const key of orderedSectionKeys(sections)) {
    if (key === "公司简介" && intro) continue;
    const body = cleanBlock(sections[key]);
    if (!body) continue;
    lines.push("", key, body);
  }

  if (options.includeSourceCount) {
    const count = Array.isArray(entry.sourceIds) ? entry.sourceIds.length : 0;
    lines.push("", `引用来源：${count} 个`);
  }

  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function orderedSectionKeys(sections = {}) {
  const keys = Object.keys(sections || {}).filter((key) => cleanBlock(sections[key]));
  const known = COMPANY_SECTION_ORDER.filter((key) => keys.includes(key));
  const rest = keys.filter((key) => !COMPANY_SECTION_ORDER.includes(key)).sort();
  return [...known, ...rest];
}

function normalizeAliases(value) {
  if (Array.isArray(value)) return value.map((item) => String(item || "").trim()).filter(Boolean);
  return String(value || "")
    .split(/[、,，;；\n\r/｜|]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function cleanBlock(value) {
  return String(value || "")
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

module.exports = { formatCompanyFullInfo };
