(function initCompanyInvestmentCategoryMatcher(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.WikiCompanyInvestmentCategoryMatcher = api;
})(typeof globalThis !== "undefined" ? globalThis : this, createCompanyInvestmentCategoryMatcherApi);

function createCompanyInvestmentCategoryAliases() {
  return {
    "大模型": ["大语言模型", "基础模型", "生成式 AI 模型", "LLM"],
    "AI 应用": ["人工智能应用", "AI 产品", "AI应用"],
    "AI Infra": ["AI 基础设施", "AI 算力基础设施", "模型基础设施", "边缘AI硬件", "边缘 AI 硬件", "AI硬件", "AI 硬件", "本地推理"],
    "AI Agent": ["智能体", "智能代理", "Agent 平台", "代理型人工智能", "AI代理"],
    "数据智能": ["数据分析", "商业智能", "BI 平台"],
    "AIGC": ["生成式 AI", "内容生成"],
    "具身智能": ["空间智能", "世界模型", "类人智能", "空间与语言融合"],
    "量子计算": ["量子计算机", "量子算力", "量子算法", "量子云平台"],
    "量子通信与安全": ["量子通信", "量子安全", "量子密码", "量子密钥分发", "量子随机数", "量子随机数芯片", "QKD", "QRNG"],
    "量子精密测量与传感": ["量子测量", "量子精密测量", "量子传感", "量子雷达", "量子磁力计", "量子重力仪", "原子钟"],
    "量子器件与基础设施": ["单光子源", "单光子探测器", "量子测控", "稀释制冷机", "量子芯片EDA"],
    "芯片设计": ["芯片研发设计", "集成电路设计", "IC 设计", "模拟芯片", "数字芯片"],
    "AI 芯片": ["算力芯片", "推理芯片", "训练芯片"],
    "功率半导体": ["功率器件", "IGBT", "SiC", "MOSFET"],
    "传感器": ["传感芯片"],
    "电子元器件": ["被动元件", "连接器", "Micro-LED", "MicroLED", "Micro LED", "LED显示", "显示技术"],
    "消费电子": ["智能硬件", "可穿戴设备", "智能床垫", "智能枕头"],
    "IT 运维": ["运维平台", "可观测性", "监控告警"],
    "数据存储": ["软件定义存储", "分布式存储", "数据基础设施", "对象存储", "块存储", "文件存储"],
    "数据安全": ["数据保护", "数据防泄漏", "数据库安全", "DLP", "data protection", "data loss prevention"],
    "网络安全": ["信息安全", "云安全", "终端安全", "身份安全", "进攻性安全", "渗透测试", "攻击面管理", "红队", "cybersecurity", "offensive security", "penetration testing", "attack surface management"],
    "半导体材料": ["半导体硅片", "晶圆材料", "硅晶圆"],
    "汽车零部件": ["汽车部件", "汽车配件"],
    "地热能源": ["地热发电", "超热地热", "地热钻井"],
    "文旅运营": ["旅游景区运营", "文旅产业运营"],
    "文化服务": ["系列人间", "文化传播", "公共文化服务"],
    "地产开发服务": ["地产开发服务商", "房地产开发服务"],
    "企业 AI": ["企业级 AI", "企业人工智能"],
    "DevTools": ["SDLC", "软件开发生命周期", "Software Factory", "开发者工具", "开发工具", "控制平面"],
    "工业软件": ["CAD", "CAE", "CAM", "MES"],
    "能源数字化": ["电力调度", "能源信息化", "电力信息化", "电力系统集成", "电力系统运行保障"],
    "核聚变": ["核聚变", "可控核聚变", "聚变能源", "聚变能", "FRC脉冲磁约束", "磁零点约束", "仿星器", "高温超导强场磁体"],
    "汽车软件": ["车载软件"],
    "新能源汽车": ["新能源车"],
    "航空制造": ["航空电子", "航电", "机载航电", "国产航空电子", "大飞机"],
    "创新药": ["生物制药", "生物医药", "生物技术", "制药公司", "药物研发", "新药研发", "治疗药物", "肿瘤药物", "小分子疗法", "小分子药物", "抗体药物", "精准肿瘤药", "临床阶段", "药物管线", "创新疗法"],
    "细胞与基因治疗": ["细胞疗法", "细胞治疗", "基因疗法", "基因治疗", "干细胞", "CAR-T", "CGT"],
    "再生医学与生物材料": ["再生医学", "生物材料", "组织修复", "纳米囊泡", "细胞外囊泡"],
    "医疗器械": ["医疗设备", "医疗器材", "手术机器人", "影像设备", "检测设备", "体外诊断", "IVD"],
    "AI 医疗": ["医疗 AI", "AI 医疗", "医疗人工智能", "数智化临床", "智能临床", "临床研究加速器", "医疗大数据"],
    "数字疗法": ["数字治疗", "DTx"],
    "基因检测": ["基因测序", "基因检测", "分子诊断"],
    "合成生物": ["合成生物学"],
    "医疗服务": ["诊疗服务", "康复服务", "医疗机构", "医院服务", "医疗保健住房", "住房稳定平台", "医疗保健平台", "healthcare housing"],
    "医药研发工具": ["CRO", "临床研究", "临床试验", "药物发现", "药物筛选", "医药研发平台"],
    "支付": ["支付平台", "收单"],
    "财富管理": ["量化交易", "交易策略", "AI交易", "AI 交易", "交易策略执行"],
    "游戏": ["游戏开发", "游戏工作室"],
    "体育娱乐": ["体育娱乐", "体育俱乐部", "职业体育", "职业曲棍球俱乐部", "体育赛事", "体育联盟"],
    "职业教育": ["职教"],
    "商业航天": ["遥感卫星", "卫星星座"],
    "物业科技": ["房屋托管", "民宿运营", "物业运营", "装修采购供应链", "房型运营"],
    "仓储自动化": ["仓储机器人"],
    "智能船舶": ["智能船艇", "船舶智驾", "船舶智能驾驶", "无人船", "船舶座舱"]
  };
}

const CATEGORY_ALIASES = createCompanyInvestmentCategoryAliases();
const BUSINESS_CONTEXT_RE = /(主营|主业|专注|定位|所属行业|是一家|核心产品|核心业务|研发|设计|生产|销售|提供.{0,12}(?:产品|平台|解决方案)|开发|构建|打造|聚焦|致力于)/i;
const AI_CONFIRMED_CATEGORY_LEVEL2 = new Set(["大模型", "AI 应用", "传感器"]);
const MAX_COMPANY_CATEGORY_CANDIDATES = 6;
const MAX_COMPANY_CATEGORY_PAIRS = 2;

function createCompanyInvestmentCategoryMatcherApi() {
  return {
    normalizeCompanyTaxonomy,
    companyCategoryRequiresAiConfirmation,
    getAuthoritativeCompanyDirectoryCategoryPairs,
    getCompanyDirectoryCategoryCandidates,
    getCompanyInvestmentCategoryPairs,
    getCompanyInvestmentFieldText,
    inferCompanyInvestmentCategoryPairs,
    getCompanyDirectoryClassificationSignature,
    getLegacyCompanyDirectoryClassificationSignature,
    getCompanyDirectoryTaxonomySignature,
    getPersistedCompanyDirectoryCategoryPairs,
    isCurrentCompanyDirectoryClassificationSignature,
    looksLikeCompanyTaxonomyListing
  };
}

function normalizeCompanyTaxonomy(value) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => ({
      level1: String(item?.level1 || "").trim(),
      level2: Array.isArray(item?.level2) ? item.level2.map(normalizeCompanyTaxonomyLevel2).filter(Boolean) : []
    }))
    .filter((item) => item.level1 && item.level2.length);
}

function normalizeCompanyTaxonomyLevel2(value) {
  if (value && typeof value === "object") {
    return String(value.name || value.level2 || value.label || value.value || "").trim();
  }
  return String(value || "").trim();
}

function getCompanyInvestmentCategoryPairs(entry = {}, taxonomy = []) {
  const authoritativeCategories = getAuthoritativeCompanyDirectoryCategoryPairs(entry, taxonomy);
  if (authoritativeCategories.length) return authoritativeCategories;
  return getCompanyDirectoryCategoryCandidates(entry, taxonomy).filter(
    (pair) => !companyCategoryRequiresAiConfirmation(pair)
  ).slice(0, MAX_COMPANY_CATEGORY_PAIRS);
}
function getCompanyInvestmentFieldText(entry = {}) {
  const candidates = [
    entry?.sections?.投资领域,
    entry?.companyIntroData?.basicInfo?.投资领域,
    entry?.companyIntroData?.basicInfo?.fields?.投资领域,
    entry?.companyIntroData?.basicInfo?.所属行业,
    entry?.companyIntroData?.basicInfo?.fields?.所属行业
  ];
  return candidates
    .map((value) => String(value || "").replace(/\s+/g, " ").trim())
    .find((value) => value && !isUnclassifiedInvestmentField(value)) || "";
}
function isUnclassifiedInvestmentField(value = "") {
  const normalized = String(value || "")
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(/／/g, "/")
    .replace(/：/g, ":")
    .replace(/；/g, ";");
  return [
    "未明确",
    "未明确领域",
    "其他/未明确领域",
    "其他:未明确领域",
    "一级类目:其他;二级类目:未明确领域"
  ].includes(normalized);
}
function getAuthoritativeCompanyDirectoryCategoryPairs(entry = {}, taxonomy = []) {
  return getPersistedCompanyDirectoryCategoryPairs(entry, taxonomy);
}
function getCompanyDirectoryCategoryCandidates(entry = {}, taxonomy = []) {
  const rawFieldText = [
    entry?.sections?.投资领域,
    entry?.companyIntroData?.basicInfo?.投资领域,
    entry?.companyIntroData?.basicInfo?.所属行业
  ].filter(Boolean).join("\n");
  const fieldText = looksLikeCompanyTaxonomyListing(rawFieldText, taxonomy) ? "" : rawFieldText;
  const primaryText = [
    entry?.title,
    entry?.summary
  ].filter(Boolean).join("\n");
  return inferCompanyInvestmentCategoryPairs(primaryText, taxonomy, {
    fieldText,
    secondaryText: buildCompanyDirectorySecondaryText(entry),
    maxPairs: MAX_COMPANY_CATEGORY_CANDIDATES
  });
}
function companyCategoryRequiresAiConfirmation(pair = {}) {
  return AI_CONFIRMED_CATEGORY_LEVEL2.has(String(pair?.level2 || pair || "").trim());
}

function buildCompanyDirectorySecondaryText(entry = {}) {
  return [
    entry?.sections?.公司简介 && `公司简介：${entry.sections.公司简介}`,
    entry?.sections?.核心业务 && `核心业务：${entry.sections.核心业务}`,
    entry?.sections?.产品与服务 && `公司提供的产品与服务：${entry.sections.产品与服务}`,
    entry?.sections?.商业模式 && `商业模式：${entry.sections.商业模式}`,
    entry?.sections?.公司定位 && `公司定位：${entry.sections.公司定位}`
  ].filter(Boolean).join("\n");
}
function getPersistedCompanyDirectoryCategoryPairs(entry = {}, taxonomy = []) {
  const classification = entry?.directoryCategoryClassification;
  if (!classification || !["ai", "manual", "unclassified"].includes(classification.method)) return [];
  if (!isCurrentCompanyDirectoryClassificationSignature(classification.sourceSignature, entry)) return [];
  const allowed = new Set(normalizeCompanyTaxonomy(taxonomy)
    .flatMap((category) => category.level2.map((level2) => `${category.level1}/${level2}`)));
  const seen = new Set();
  return (Array.isArray(classification.categories) ? classification.categories : [])
    .map((item) => ({
      level1: String(item?.level1 || "").trim(),
      level2: String(item?.level2 || "").trim(),
      confidence: Number(item?.confidence || 0)
    }))
    .filter((item) => (
      (classification.method !== "ai" || item.confidence >= 0.6)
      && allowed.has(`${item.level1}/${item.level2}`)
    ))
    .filter((item) => {
      const key = `${item.level1}/${item.level2}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 1)
    .map(({ level1, level2 }) => ({ level1, level2 }));
}
function getCompanyDirectoryClassificationSignature(entry = {}) {
  return fingerprint([
    entry?.title,
    entry?.summary,
    buildCompanyDirectorySecondaryText(entry)
  ], "v2");
}
function getLegacyCompanyDirectoryClassificationSignature(entry = {}) {
  return fingerprint([
    entry?.title,
    entry?.summary,
    entry?.sections?.投资领域,
    entry?.companyIntroData?.basicInfo?.投资领域,
    entry?.companyIntroData?.basicInfo?.所属行业,
    [
      entry?.companyIntro,
      entry?.sections?.核心业务 && `核心业务：${entry.sections.核心业务}`,
      entry?.sections?.产品与服务 && `公司提供的产品与服务：${entry.sections.产品与服务}`,
      entry?.sections?.公司定位 && `公司定位：${entry.sections.公司定位}`
    ].filter(Boolean).join("\n")
  ], "v1");
}
function isCurrentCompanyDirectoryClassificationSignature(signature, entry = {}) {
  return signature === getCompanyDirectoryClassificationSignature(entry)
    || signature === getLegacyCompanyDirectoryClassificationSignature(entry);
}
function getCompanyDirectoryTaxonomySignature(taxonomy = []) {
  return fingerprint(normalizeCompanyTaxonomy(taxonomy).flatMap((category) => [category.level1, ...category.level2]));
}

function fingerprint(parts = [], version = "v1") {
  const text = parts.map((part) => String(part || "").replace(/\s+/g, " ").trim()).join("\n");
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `${version}_${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

function inferCompanyInvestmentCategoryPairs(text = "", taxonomy = [], options = {}) {
  const normalizedTaxonomy = normalizeCompanyTaxonomy(taxonomy);
  const primaryText = String(options.primaryText || text || "");
  const fieldText = String(options.fieldText || "");
  const secondaryText = String(options.secondaryText || "");
  const candidates = new Map();

  normalizedTaxonomy.forEach((category, categoryIndex) => {
    category.level2.forEach((level2, level2Index) => {
      const pair = { level1: category.level1, level2 };
      const order = categoryIndex * 1000 + level2Index;
      const primaryScore = scoreCategoryText(primaryText, level2, { requireBusinessContext: true, exactScore: 100, aliasScore: 90 });
      const secondaryScore = scoreCategoryText(secondaryText, level2, { requireBusinessContext: true, exactScore: 65, aliasScore: 60 });
      let fieldScore = scoreCategoryText(fieldText, level2, { requireBusinessContext: false, exactScore: 55, aliasScore: 50 });
      if (fieldScore && includesNormalized(normalizeInvestmentText(primaryText), category.level1)) fieldScore += 30;
      const score = Math.max(primaryScore, secondaryScore, fieldScore);
      if (score) candidates.set(`${category.level1}/${level2}`, { pair, score, order });
    });
  });

  const ranked = Array.from(candidates.values()).sort((a, b) => b.score - a.score || a.order - b.order);
  const strong = ranked.filter((candidate) => candidate.score >= 60);
  return (strong.length ? strong : ranked)
    .slice(0, Math.max(1, Number(options.maxPairs) || MAX_COMPANY_CATEGORY_PAIRS))
    .map((candidate) => candidate.pair);
}

function scoreCategoryText(text, level2, { requireBusinessContext, exactScore, aliasScore }) {
  const source = String(text || "");
  if (!source) return 0;
  const normalized = normalizeInvestmentText(source);
  if (termMatches(source, normalized, level2, requireBusinessContext)) return exactScore;
  const aliases = CATEGORY_ALIASES[level2] || [];
  for (const alias of aliases) {
    if (termMatches(source, normalized, alias, requireBusinessContext)) return aliasScore;
  }
  return 0;
}

function termMatches(text, normalizedText, term, requireBusinessContext) {
  if (!aliasMatches(text, normalizedText, term)) return false;
  if (!requireBusinessContext) return true;
  const context = { text: String(text || ""), normalizedText, sentences: null };
  return findSentencesContainingAlias(context, term).some((sentence) => BUSINESS_CONTEXT_RE.test(sentence));
}

function findSentencesContainingAlias(context, alias) {
  const sentences = getSentenceIndex(context);
  if (isShortAsciiAlias(alias)) {
    return sentences.filter((sentence) => aliasMatches(sentence.raw, sentence.normalized, alias)).map((sentence) => sentence.raw);
  }
  const normalizedAlias = normalizeInvestmentText(alias);
  return sentences.filter((sentence) => sentence.normalized.includes(normalizedAlias)).map((sentence) => sentence.raw);
}

function getSentenceIndex(context) {
  if (context.sentences) return context.sentences;
  context.sentences = String(context.text || "")
    .split(/[。！？；;\n]/)
    .map((sentence) => sentence.trim())
    .filter(Boolean)
    .map((raw) => ({ raw, normalized: normalizeInvestmentText(raw) }));
  return context.sentences;
}

function aliasMatches(text, normalizedText, alias) {
  if (isShortAsciiAlias(alias)) {
    return new RegExp(`(^|[^A-Za-z0-9])${escapeRegExp(String(alias))}([^A-Za-z0-9]|$)`, "i").test(String(text || ""));
  }
  return includesNormalized(normalizedText, alias);
}

function isShortAsciiAlias(value) {
  return /^[A-Za-z0-9]{2,4}$/.test(String(value || "").trim());
}

function escapeRegExp(value) {
  return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function includesNormalized(normalizedText, needle) {
  const normalizedNeedle = normalizeInvestmentText(needle);
  return normalizedNeedle.length >= 2 && String(normalizedText || "").includes(normalizedNeedle);
}

function normalizeInvestmentText(value) {
  return String(value || "").toLowerCase().replace(/[\s\-_/·・：:、，,]+/g, "");
}

function looksLikeCompanyTaxonomyListing(text = "", taxonomy = []) {
  const normalizedText = normalizeInvestmentText(text);
  if (!normalizedText) return false;
  let level1Hits = 0;
  let level2Hits = 0;
  for (const item of normalizeCompanyTaxonomy(taxonomy)) {
    if (includesNormalized(normalizedText, item.level1)) level1Hits += 1;
    for (const level2 of item.level2) {
      if (includesNormalized(normalizedText, level2)) level2Hits += 1;
    }
  }
  return level1Hits >= 4 && level2Hits >= 12;
}
