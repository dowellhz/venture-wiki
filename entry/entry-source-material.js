const { readFile } = require("node:fs/promises");
const path = require("node:path");

function buildRegenerationMaterialText(sources, { cleanText, isUsableSourcePage }) {
  return sources.map((source, index) => {
    const sourceId = `来源${index + 1}`;
    const metadata = [
      source.title ? `来源标题：${source.title}` : "",
      source.path ? `来源地址：${source.path}` : "",
      source.type ? `来源类型：${source.type}` : "",
      source.trustPriority ? `可信度：${source.trustPriority}` : inferSourceTrustPriority(source)
    ].filter(Boolean).join("\n");
    const rawText = selectUsableSourceText(source);
    const parsedText = cleanText(rawText);
    const prospectusHighlights = cleanText(buildProspectusHighlights(source, rawText));
    const structuredHighlights = cleanText(buildStructuredReportHighlights(rawText));
    const summary = cleanText(source.summary || "");
    const pageTexts = (source.publicPages || [])
      .filter(isUsableSourcePage)
      .map((page) => cleanText(page.rawText || ""))
      .filter((text) => text && !text.includes("当前文件未解析到正文。"));
    return [
      metadata ? `${metadata}\n来源编号：${sourceId}` : "",
      prospectusHighlights ? `${prospectusHighlights}\n来源编号：${sourceId}` : "",
      structuredHighlights ? `${structuredHighlights}\n来源编号：${sourceId}` : "",
      parsedText && !parsedText.includes("当前文件未解析到正文。") ? `${parsedText}\n来源编号：${sourceId}` : "",
      summary && !summary.includes("当前文件未解析到正文。") ? `${summary}\n来源编号：${sourceId}` : "",
      ...pageTexts.map((text) => `${text}\n来源编号：${sourceId}`)
    ].filter(Boolean).join("\n\n");
  }).filter(Boolean).join("\n\n");
}

async function hydrateArchivedUploadedText(sources) {
  await Promise.all((sources || []).map(async (source) => {
    if (!source || !source.archivePath || hasUsableSourceText(source)) return;
    try {
      const uploadedPath = path.join(source.archivePath, "uploaded.md");
      const uploaded = await readFile(uploadedPath, "utf8");
      if (uploaded.trim()) source.archivedUploadedText = uploaded;
    } catch {
      // Missing archives should not block regeneration; the normal source fields still apply.
    }
  }));
}

function hasUsableSourceText(source) {
  const text = String(source.parsedText || source.extractedMarkdown || "").trim();
  return text.length >= 80 &&
    !text.includes("当前文件未解析到正文") &&
    !text.includes("未获得可用内容");
}

function selectUsableSourceText(source) {
  for (const text of [source?.parsedText, source?.extractedMarkdown, source?.archivedUploadedText]) {
    const value = String(text || "").trim();
    if (value.length >= 20 && !value.includes("当前文件未解析到正文") && !value.includes("未获得可用内容")) return value;
  }
  return "";
}

function buildProspectusHighlights(source, text) {
  const body = String(text || "").trim();
  if (body.length < 20000 || !isProspectusLikeSource(source, body)) return "";
  const groups = [
    ["发行与上市", ["本次发行概况", "发行股票类型", "发行股数", "拟上市证券交易所", "募集资金", "募集资金投资项目"]],
    ["公司与股权", ["发行人基本信息", "公司设立情况", "股本", "股东变化", "控股股东", "实际控制人", "前十名股东", "主要股东"]],
    ["团队与治理", ["董事、监事、高级管理人员", "核心技术人员", "员工情况", "股权激励"]],
    ["业务与产品", ["主营业务", "主要产品", "主要产品和服务", "业务模式", "销售模式", "采购模式", "生产模式"]],
    ["客户与供应商", ["主要客户", "前五大客户", "主要供应商", "前五大供应商", "原材料采购"]],
    ["技术与研发", ["核心技术", "研发费用", "研发人员", "发明专利", "专利", "技术先进性"]],
    ["财务经营", ["营业收入", "主营业务收入", "毛利率", "净利润", "扣非后净利润", "研发投入", "现金流"]],
    ["市场竞争", ["市场地位", "市场份额", "竞争优势", "竞争劣势", "行业竞争", "竞争对手"]],
    ["风险因素", ["风险因素", "经营风险", "技术风险", "市场竞争风险", "毛利率", "客户集中", "供应商"]]
  ];
  const sections = [];
  const used = new Set();
  for (const [label, keywords] of groups) {
    const snippets = [];
    for (const keyword of keywords) {
      const snippet = findKeywordSnippet(body, keyword, used);
      if (snippet) snippets.push("【" + keyword + "】" + snippet);
      if (snippets.length >= 3) break;
    }
    if (snippets.length) sections.push("### 招股书关键摘录/" + label + "\n" + snippets.join("\n"));
  }
  if (!sections.length) return "";
  return [
    "以下为系统从长篇招股说明书/申报稿中预抽取的关键证据，优先用于更新 Wiki 字段。",
    ...sections
  ].join("\n\n");
}

function buildStructuredReportHighlights(sourceOrText, maybeText) {
    const text = maybeText === undefined ? sourceOrText : maybeText;
  const body = String(text || "").trim();
  if (body.length < 2500) return "";
  const groups = [
    ["公司简介", ["公司概览", "公司简介", "核心结论", "研究对象", "成立于", "定位为", "一站式"]],
    ["核心业务", ["主要业务", "业务范围", "产品与服务", "服务对象", "国际直发", "海外仓", "本地派送", "末端配送"]],
    ["商业模式", ["商业模式", "收入来源", "成本结构", "单位经济", "盈利关键", "定价", "收费"]],
    ["融资历史", ["融资方面", "融资", "投资方", "领投", "跟投", "资金用于", "A+ 轮", "A轮"]],
    ["财务与经营数据", ["经营数据", "收入", "营收", "利润", "单量", "毛利", "订单", "财务", "公开资料没有披露"]],
    ["行业地位", ["行业机会", "市场规模", "增长驱动", "市场趋势", "行业空间", "长期机会"]],
    ["竞争对手", ["竞争格局", "竞争", "国际综合物流巨头", "主要玩家", "本地和区域物流公司", "平台自有"]],
    ["近期动态", ["完成", "合作", "发布", "启动", "新闻", "2021", "2025", "2026"]],
    ["风险与问题", ["主要风险", "风险", "服务体验", "清关", "税费", "末端网络", "汇率", "燃油", "安全", "政策"]],
    ["观点", ["SWOT", "未来发展建议", "投资/经营判断", "最终结论", "建议", "判断", "胜负手", "关键观察指标"]]
  ];
  const sections = [];
  const used = new Set();
  for (const [label, keywords] of groups) {
    const snippets = [];
    for (const keyword of keywords) {
      const snippet = findKeywordSnippet(body, keyword, used);
      if (snippet) snippets.push("【" + keyword + "】" + snippet);
      if (snippets.length >= 3) break;
    }
    if (snippets.length) sections.push("### Wiki栏目预摘录/" + label + "\n" + snippets.join("\n"));
  }
  if (!sections.length) return "";
  return [
    "以下为系统按 Wiki 栏目从上传资料中预摘录的证据。生成或更新 sections 时必须优先检查这些证据；有证据的栏目不得写无证据。",
    ...sections
  ].join("\n\n");
}

function isProspectusLikeSource(source, text) {
  const title = String((source && source.title) || "") + " " + String((source && source.path) || "");
  return /招股|招股说明书|申报稿|上市|IPO|科创板|创业板/i.test(title) ||
    /招股说明书|首次公开发行股票|本次发行|拟上市证券交易所/.test(String(text || "").slice(0, 20000));
}

function findKeywordSnippet(text, keyword, used) {
  const body = String(text || "");
  const positions = [];
  let start = 0;
  while (positions.length < 8) {
    const index = body.indexOf(keyword, start);
    if (index < 0) break;
    positions.push(index);
    start = index + keyword.length;
  }
  for (const index of positions) {
    const bucket = Math.floor(index / 500);
    if (used.has(bucket)) continue;
    used.add(bucket);
    return body.slice(Math.max(0, index - 240), Math.min(body.length, index + 900))
      .replace(/## Page \d+[^\n]*/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }
  return "";
}

function inferSourceTrustPriority(source) {
  if (source?.type === "当前正文") return "第二优先级：现有条目数据";
  if (source?.sourcePriority === "upload-first" ||
      /上传|文件/.test(String(source?.type || source?.channel || "")) ||
      /^browser-local:|^pasted:/i.test(String(source?.path || source?.originalPath || ""))) {
    return "第一优先级：员工上传文件";
  }
  if (source?.publicPages?.length || /互联网|网页|搜索/.test(String(source?.type || source?.channel || ""))) {
    return "第三优先级：互联网搜索资料";
  }
  return "第二优先级：现有条目数据";
}

function sourceTrustRank(source) {
  if (source?.sourcePriority === "upload-first" ||
      /上传|文件/.test(String(source?.type || source?.channel || "")) ||
      /^browser-local:|^pasted:/i.test(String(source?.path || source?.originalPath || ""))) {
    return 1;
  }
  if (source?.type === "当前正文") return 2;
  if (source?.publicPages?.length || /互联网|网页|搜索/.test(String(source?.type || source?.channel || ""))) {
    return 3;
  }
  return 2;
}

function sortSourcesByTrustPriority(sources) {
  return sources
    .map((source, index) => ({ source, index }))
    .sort((a, b) => sourceTrustRank(a.source) - sourceTrustRank(b.source) || a.index - b.index)
    .map((item) => item.source);
}

module.exports = {
  buildRegenerationMaterialText,
  hydrateArchivedUploadedText,
  selectUsableSourceText,
  buildProspectusHighlights,
  buildStructuredReportHighlights,
  sourceTrustRank,
  sortSourcesByTrustPriority
};
