(function initWikiLocalDraftModel(global) {
  const DEFAULT_MISSING_INFO = "当前来源未找到相关可确认信息，需补充材料或人工核验。";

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

  function create(deps = {}) {
    const {
      templates = {},
      getCompanyTaxonomy = () => [],
      getDraftCount = () => 0
    } = deps;

    function inferType(text) {
      const value = String(text || "");
      const rules = [
        ["政策法规", ["政策", "法规", "监管", "通知", "备案", "许可证"]],
        ["人物", ["人物", "高管", "创始人", "CEO", "访谈", "任命", "离职"]],
        ["行业", ["行业", "市场规模", "产业链", "趋势", "主要玩家", "政策环境"]],
        ["公司", ["公司", "融资", "收入", "产品", "竞争对手", "商业模式"]]
      ];
      const hit = rules
        .map(([type, words]) => ({ type, score: words.reduce((sum, word) => sum + (value.includes(word) ? 1 : 0), 0) }))
        .sort((a, b) => b.score - a.score)[0];
      return hit.score > 0 ? hit.type : "内部项目";
    }

    function inferTitle(text, fileName, type) {
      const value = String(text || "");
      const companyMatch = value.match(/([\u4e00-\u9fa5A-Za-z0-9]{2,18})(公司|集团|智能|科技|机器人)/);
      const industryMatch = value.match(/([\u4e00-\u9fa5A-Za-z0-9]{2,18})(行业|产业|市场)/);
      if (type === "公司" && companyMatch) return companyMatch[0].replace(/(公司|集团)$/, "");
      if (type === "行业" && industryMatch) return industryMatch[0];
      if (fileName) return String(fileName).replace(/\.[^.]+$/, "");
      return `${type}资料 ${getDraftCount() + 1}`;
    }

    function summarize(text) {
      const normalized = String(text || "").replace(/\s+/g, " ").trim();
      if (!normalized) return "系统已记录该资料的元数据，正文解析服务接入后可生成完整摘要。";
      return normalized.slice(0, 126) + (normalized.length > 126 ? "..." : "");
    }

    function buildSections(type, text) {
      const summary = summarize(text);
      const template = Array.isArray(templates[type]) ? templates[type] : [];
      return Object.fromEntries(template.map((name, index) => {
        if (type === "公司" && name === "投资领域") return [name, inferInvestmentField(text)];
        const suffix = index === 0 ? summary : `当前来源未找到与「${name}」相关的可确认信息，需补充材料或人工核验。`;
        return [name, suffix];
      }));
    }

    function inferInvestmentField(text) {
      const haystack = String(text || "");
      const taxonomy = getCompanyTaxonomy();
      if (looksLikeInvestmentTaxonomyListing(haystack, taxonomy)) return DEFAULT_MISSING_INFO;
      const matches = taxonomy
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
      if (!matches.length) return DEFAULT_MISSING_INFO;
      return matches
        .map((item) => `一级类目：${item.level1}；二级类目：${Array.from(new Set(item.level2)).slice(0, 3).join("、")}`)
        .join("\n");
    }

    return {
      inferType,
      inferTitle,
      summarize,
      buildSections,
      inferInvestmentField,
      scoreInvestmentFieldItem,
      scoreInvestmentAlias,
      findSentenceContainingAlias,
      normalizeInvestmentText,
      looksLikeInvestmentTaxonomyListing
    };
  }

  function scoreInvestmentFieldItem(text, item) {
    const normalizedText = normalizeInvestmentText(text);
    return (item.level2 || [])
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
    return normalizedAlias.length >= 4 ? 4 : 2;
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
    for (const item of Array.isArray(taxonomy) ? taxonomy : []) {
      if (normalizedText.includes(normalizeInvestmentText(item.level1))) level1Hits += 1;
      for (const level2 of item.level2 || []) {
        if (normalizedText.includes(normalizeInvestmentText(level2))) level2Hits += 1;
      }
    }
    return level1Hits >= 4 && level2Hits >= 12;
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiLocalDraftModel = api;
})(typeof window !== "undefined" ? window : globalThis);
