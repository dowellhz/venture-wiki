const { Result } = require("../../shared/result.js");

function verifyToken(payload, config) {
  if (!config.verificationToken) return { ok: true };
  const token = payload.token || payload?.header?.token || payload?.event?.token;
  if (token !== config.verificationToken) return Result.fail("飞书 verification token 不匹配");
  return { ok: true };
}

function hasIncomingMaterialEvent(event) {
  const text = String(event?.text || "");
  const cleanText = stripUrls(stripFeishuCommandText(text));
  return Boolean(cleanText || extractUrls(text).length || event?.files?.length);
}

function extractCompanyName(text) {
  const value = String(text || "");
  const patterns = [
    /(?:^|\n)\s*(?:公司|企业|条目)\s*[:：]\s*([^\n#，,；;]{2,80})/,
    /(?:^|\s)#公司\s+([^\n#，,；;]{2,80})/,
    /(?:^|\s)入库\s+([^\n#，,；;]{2,80})/
  ];
  for (const pattern of patterns) {
    const match = value.match(pattern);
    if (match?.[1]) return cleanCompanyName(match[1]);
  }
  return "";
}

function cleanCompanyName(value) {
  return String(value || "")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[。.!！]$/, "")
    .trim();
}

function stripFeishuCommandText(text) {
  return String(text || "")
    .split(/\n+/)
    .map((line) => line.trim())
    .filter((line) => line && !/^(?:公司|企业|条目)\s*[:：]/.test(line) && !/^#公司\b/.test(line))
    .join("\n")
    .trim();
}

function extractUrls(text) {
  return Array.from(new Set(String(text || "").match(/https?:\/\/[^\s<>"'，。；;]+/g) || []));
}

function stripUrls(text) {
  return String(text || "")
    .replace(/https?:\/\/[^\s<>"'，。；;]+/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function formatFetchedPageForMaterial(page, index) {
  const text = String(page?.text || page?.rawMarkdown || "").trim();
  if (!text) return "";
  const title = String(page?.title || page?.url || `链接 ${index + 1}`).trim();
  const url = String(page?.url || "").trim();
  const engine = String(page?.extractionEngine || "").trim();
  return [
    `## 飞书链接正文 ${index + 1}`,
    `- 标题：${title}`,
    url ? `- URL：${url}` : "",
    engine ? `- Extractor：${engine}` : "",
    "",
    text
  ].filter((line) => line !== "").join("\n");
}

function isConnectionTestText(text) {
  return String(text || "").trim() === "调通测试";
}

function extractPlainCompanyQuery(event) {
  const text = String(event?.text || "").trim();
  if (!text || event?.files?.length || extractUrls(text).length) return "";
  if (/[\n\r]/.test(text)) return "";
  if (/^(?:公司|企业|条目)\s*[:：]/.test(text) || /^#公司\b/.test(text) || /^入库\b/.test(text)) return "";
  const profileLookupText = extractCompanyProfileLookupText(text);
  if (profileLookupText) return profileLookupText;
  if (text.length < 2 || text.length > 40) return "";
  if (isGenericCompanyFieldText(text)) return "";
  if (isQuestionLikeText(text) || /^(?:我)?(?:问|查|看|要|想看|想问|了解|列出)/.test(text)) return "";
  return cleanCompanyName(text);
}

function extractCompanyProfileLookupText(text) {
  const value = String(text || "").trim();
  if (!value || /[\n\r?？]/.test(value)) return "";
  if (!looksLikeCompanyProfileRequest(value)) return "";
  const stripped = value
    .replace(/^(?:请|帮我|麻烦|给我|我想看|我想了解|想看|想了解|查看|查询|看一下|看下|介绍一下|说一下)\s*/, "")
    .replace(/(?:的)?(?:详细介绍|完整介绍|完整资料|全部资料|公司资料|公司材料|完整信息|详细信息|详情|档案|完整档案|公司档案)\s*$/i, "")
    .replace(/^(?:详细介绍|完整介绍|完整资料|全部资料|公司资料|公司材料|完整信息|详细信息|详情|档案|完整档案|公司档案)\s*/, "")
    .replace(/^(?:公司|企业)\s*[:：]\s*/, "")
    .trim();
  if (!stripped || stripped.length < 2 || stripped.length > 80) return "";
  if (isGenericCompanyFieldText(stripped)) return "";
  return cleanCompanyName(stripped);
}

function looksLikeCompanyProfileRequest(text) {
  const value = String(text || "").trim();
  return /(?:详细介绍|完整介绍|完整资料|全部资料|公司资料|公司材料|完整信息|详细信息|详情|档案|完整档案|公司档案)\s*$/i.test(value)
    || /^(?:详细介绍|完整介绍|完整资料|全部资料|公司资料|公司材料|完整信息|详细信息|详情|档案|完整档案|公司档案)\s*/i.test(value);
}

function shouldTreatPendingMaterialReplyAsQuestion(event) {
  const text = String(event?.text || "").trim();
  if (!text || event?.files?.length || extractUrls(text).length) return false;
  if (extractCompanyQueryCommand(event) || isCreationConfirmation(text)) return false;
  if (isQuestionLikeText(text)) return true;
  return /^(?:我)?(?:问|查|看|想问|想看|了解|列出)/.test(text);
}

function extractLocalCompanyLookupText(event) {
  const explicitCompanyName = extractCompanyQueryCommand(event);
  if (explicitCompanyName) return explicitCompanyName;
  return extractPlainCompanyQuery(event);
}

function extractCompanyQueryCommand(event) {
  const text = String(event?.text || "").trim();
  if (!text || event?.files?.length || extractUrls(text).length) return "";
  if (/[\n\r]/.test(text)) return "";
  const match = text.match(/^公司(?::|：|[\s\u3000]+)(.{1,80})$/);
  if (!match?.[1]) return "";
  const companyName = cleanCompanyName(match[1]);
  if (!companyName || isGenericCompanyFieldText(companyName)) return "";
  return companyName;
}

function isPlainQuestionForActiveCompany(event) {
  const text = String(event?.text || "").trim();
  if (!text || event?.files?.length || extractUrls(text).length) return false;
  if (isConnectionTestText(text)) return false;
  if (/^(?:公司|企业|条目)\s*[:：]/.test(text) || /^#公司\b/.test(text) || /^入库\b/.test(text)) return false;
  return text.length <= 500;
}

function isPlainUnsupportedChatText(event) {
  const text = String(event?.text || "").trim();
  if (!text || event?.files?.length || extractUrls(text).length) return false;
  if (/[\n\r]/.test(text)) return false;
  if (isConnectionTestText(text)) return false;
  if (extractCompanyQueryCommand(event)) return false;
  return text.length <= 120;
}

function isQuestionLikeText(text) {
  const value = String(text || "").trim();
  return /[?？]/.test(value)
    || /(?:谁|什么|怎么|如何|多少|哪些|哪|是否|有没有|吗|呢|介绍一下|说一下|查一下|问一下|列出|为什么|原因|挑战|风险|优势|竞品|业务|产品|融资|股东|投资方|收入|营收|利润|估值|客户|案例)/.test(value)
    || isGenericCompanyFieldText(value);
}

function isAssistantMetaQuestion(text) {
  const value = String(text || "").trim();
  return /(?:你是(?:什么|哪种|哪个)?模型|你是什么|你是谁|你用的什么模型|模型版本|底层模型|系统提示|prompt|提示词)/i.test(value);
}

function isGreetingText(text) {
  return /^(?:你好|您好|嗨|hi|hello|哈喽|在吗|在不在|早上好|晚上好|下午好)[啊呀嘛\!\！。.\s]*$/i.test(String(text || "").trim());
}

function looksLikeFinancingRadarQuestion(question) {
  const text = String(question || "").trim();
  if (!text) return false;
  const asksLatest = /最新|最近|近[一二三四五六七八九十\d]+(?:天|日|周|月)|刚扫|扫描|雷达|新融资|融资动态|融资事件/.test(text);
  const asksFinancing = /融资|投融资|投资事件|创业公司|新公司|公司/.test(text);
  return asksLatest && asksFinancing;
}

function looksLikeCompanyFieldQuestion(event) {
  const text = String(event?.text || "").trim();
  if (!text || event?.files?.length || extractUrls(text).length) return false;
  if (/^(?:公司|企业|条目)\s*[:：]/.test(text) || /^#公司\b/.test(text) || /^入库\b/.test(text)) return false;
  if (text.length > 500) return false;
  return isQuestionLikeText(text);
}

function isGenericCompanyFieldText(text) {
  return /^(?:CEO|CTO|CFO|COO|CMO|创始人|创始团队|高管|管理层|团队|业务|核心业务|主营业务|产品|核心产品|融资|融资历史|股东|投资方|财务|收入|营收|利润|估值|客户|案例|竞品|竞争对手|挑战|风险|优势|官网|地址)$/i
    .test(String(text || "").trim());
}

function isCreationConfirmation(text) {
  return /^(?:确认|建立|创建|新建|建档|可以|好的|好|是|要|同意)$/i.test(String(text || "").trim());
}

function isMaterialIngestConfirmation(text) {
  return /^(?:确认|入库|可以|好的|好|是|要|同意|继续|提交|更新)$/i.test(String(text || "").trim());
}

function isCancelText(text) {
  return /^(?:取消|不用|不要|放弃|停止|否|不|算了|先不|暂时不用|先算了)$/i.test(String(text || "").trim());
}

function sanitizeJobId(value) {
  return String(value || "").replace(/[^A-Za-z0-9_-]/g, "_");
}

module.exports = {
  cleanCompanyName,
  extractCompanyName,
  extractCompanyQueryCommand,
  extractLocalCompanyLookupText,
  extractPlainCompanyQuery,
  extractUrls,
  formatFetchedPageForMaterial,
  hasIncomingMaterialEvent,
  isAssistantMetaQuestion,
  isCancelText,
  isConnectionTestText,
  isCreationConfirmation,
  isGenericCompanyFieldText,
  isGreetingText,
  isMaterialIngestConfirmation,
  isPlainQuestionForActiveCompany,
  isPlainUnsupportedChatText,
  isQuestionLikeText,
  looksLikeCompanyFieldQuestion,
  looksLikeFinancingRadarQuestion,
  sanitizeJobId,
  shouldTreatPendingMaterialReplyAsQuestion,
  stripFeishuCommandText,
  stripUrls,
  verifyToken
};
