const { NO_EVIDENCE_TEXT } = require("../shared/no-evidence-text.js");

function inferInvestmentField(text, taxonomy, intakeRules) {
  const haystack = String(text || "");
  const noEvidenceText = intakeRules?.noEvidenceText || NO_EVIDENCE_TEXT;
  const normalizedTaxonomy = normalizeCompanyTaxonomy(taxonomy);
  if (looksLikeInvestmentTaxonomyListing(haystack, normalizedTaxonomy)) return noEvidenceText;
  const matches = normalizedTaxonomy
    .filter((item) => item.level1 !== "其他")
    .map((item) => ({ ...item, hits: scoreInvestmentFieldItem(haystack, item) }))
    .map((item) => ({
      level1: item.level1,
      level2: item.hits.filter((hit) => hit.score >= 2).sort((a, b) => b.score - a.score).map((hit) => hit.level2),
      score: item.hits.reduce((sum, hit) => sum + hit.score, 0)
    }))
    .filter((item) => item.level2.length && item.score >= 2)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);
  if (!matches.length) return noEvidenceText;
  return matches
    .map((item) => `一级类目：${item.level1}；二级类目：${Array.from(new Set(item.level2)).slice(0, 3).join("、")}`)
    .join("\n");
}

const INVESTMENT_FIELD_ALIASES = {
  "大模型": ["大语言模型", "基础模型", "生成式 AI 模型", "LLM"],
  "AI 应用": ["AI 应用", "人工智能应用", "AI 产品"],
  "AI Infra": ["AI Infra", "AI 基础设施", "AI 算力基础设施", "模型基础设施"],
  "AI Agent": ["AI Agent", "智能体", "智能代理", "Agent 平台"],
  "数据智能": ["数据智能", "数据分析", "商业智能", "BI 平台"],
  "AIGC": ["AIGC", "生成式 AI", "内容生成"],
  "具身智能": ["具身智能"],
  "机器学习平台": ["机器学习平台", "MLOps"],
  "芯片设计": ["芯片设计", "芯片研发设计", "集成电路设计", "IC 设计", "模拟芯片", "数字芯片"],
  "AI 芯片": ["AI 芯片", "算力芯片", "推理芯片", "训练芯片"],
  "功率半导体": ["功率半导体", "功率器件", "IGBT", "SiC", "MOSFET"],
  "传感器": ["传感器", "传感芯片"],
  "EDA": ["EDA", "电子设计自动化"],
  "半导体设备": ["半导体设备"],
  "先进封装": ["先进封装"],
  "电子元器件": ["电子元器件", "被动元件", "连接器"],
  "IT 运维": ["软件定义存储", "分布式存储", "数据基础设施", "统一数据平台", "对象存储", "块存储", "文件存储", "SDS", "Ceph", "IT 运维"],
  "企业 AI": ["企业 AI", "企业级 AI", "企业人工智能"],
  "工业软件": ["工业软件", "CAD", "CAE", "CAM", "MES"],
  "智能制造": ["智能制造"],
  "工业自动化": ["工业自动化", "工控自动化", "工业控制"],
  "车规芯片": ["车规芯片", "汽车芯片"],
  "新能源汽车": ["新能源汽车", "新能源车"],
  "汽车软件": ["汽车软件"],
  "医疗器械": ["医疗器械"],
  "创新药": ["创新药"],
  "AI 医疗": ["AI 医疗", "医疗 AI"],
  "数字疗法": ["数字疗法"],
  "支付": ["支付"],
  "游戏": ["游戏"],
  "职业教育": ["职业教育"],
  "DeFi": ["DeFi"],
  "农业科技": ["农业科技"],
  "商业航天": ["商业航天"],
  "建筑科技": ["建筑科技"],
  "仓储自动化": ["仓储自动化"]
};

const INVESTMENT_BUSINESS_CONTEXT_RE = /(主营|主业|专注|定位|产品|平台|解决方案|业务|研发|设计|生产|销售|提供|覆盖|应用于|核心|收入|营收|客户|商业化|量产|交付)/i;

function scoreInvestmentFieldItem(text, item) {
  const normalizedText = normalizeInvestmentText(text);
  return item.level2
    .map((level2) => {
      const aliases = [level2, ...(INVESTMENT_FIELD_ALIASES[level2] || [])];
      const score = aliases.reduce((best, alias) => Math.max(best, scoreInvestmentAlias(text, normalizedText, alias)), 0);
      return { level2, score };
    })
    .filter((hit) => hit.score > 0);
}

function scoreInvestmentAlias(text, normalizedText, alias) {
  const normalizedAlias = normalizeInvestmentText(alias);
  if (!normalizedAlias || normalizedAlias.length < 2) return 0;
  if (!normalizedText.includes(normalizedAlias)) return 0;
  const sentence = findSentenceContainingAlias(text, alias);
  if (!sentence || !INVESTMENT_BUSINESS_CONTEXT_RE.test(sentence)) return 0;
  return normalizeInvestmentText(alias).length >= 4 ? 4 : 2;
}

function findSentenceContainingAlias(text, alias) {
  const normalizedAlias = normalizeInvestmentText(alias);
  return String(text || "")
    .split(/[。！？；;\n]/)
    .map((sentence) => sentence.trim())
    .find((sentence) => normalizeInvestmentText(sentence).includes(normalizedAlias)) || "";
}

function normalizeInvestmentText(value) {
  return String(value || "").toLowerCase().replace(/[\s\-_/·・]+/g, "");
}

function looksLikeInvestmentTaxonomyListing(text, taxonomy) {
  const normalizedText = normalizeInvestmentText(text);
  let level1Hits = 0;
  let level2Hits = 0;
  for (const item of taxonomy) {
    if (normalizedText.includes(normalizeInvestmentText(item.level1))) level1Hits += 1;
    for (const level2 of item.level2) {
      if (normalizedText.includes(normalizeInvestmentText(level2))) level2Hits += 1;
    }
  }
  return level1Hits >= 4 && level2Hits >= 12;
}

function getCompanyTaxonomyFromState(state, fallbackTaxonomy) {
  const configured = normalizeCompanyTaxonomy(state?.companyTaxonomy);
  return configured.length ? configured : fallbackTaxonomy;
}

function normalizeCompanyTaxonomy(value) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => ({
      level1: String(item?.level1 || "").trim(),
      level2: Array.isArray(item?.level2) ? item.level2.map((level2) => String(level2 || "").trim()).filter(Boolean) : []
    }))
    .filter((item) => item.level1 && item.level2.length);
}

module.exports = {
  inferInvestmentField,
  getCompanyTaxonomyFromState,
  normalizeCompanyTaxonomy
};
