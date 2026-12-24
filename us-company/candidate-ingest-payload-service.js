const { buildCandidateGenerationInstructions } = require("./prompts/ingest-generation-prompt.js");
const { isCumulativeFundingAmount } = require("../shared-company/funding/funding-amount-scope.js");

function buildCandidateIngestPayload(candidate = {}, jobId) {
  const companyName = candidate.nameEn || candidate.companyName || "";
  const supportingSources = buildCandidateSupportingSources(candidate);
  return {
    jobId,
    origin: "us_company_radar",
    entryType: "公司",
    companyName,
    uploader: "US雷达后台",
    channel: "US雷达",
    sourceType: "US公司雷达",
    tags: ["US", "US雷达"],
    background: true,
    autoApprove: true,
    materials: [{
      title: `${companyName} US radar profile`,
      path: candidate.sourceUrl || candidate.website || `us-company-radar://${candidate.id || companyName}`,
      channel: "US雷达",
      sourceType: "US公司雷达上下文",
      text: buildCandidateIngestText(candidate),
      supportingSources,
      requireSourceVerification: false,
      syntheticContext: true,
      generationInstructions: buildCandidateGenerationInstructions()
    }]
  };
}

function buildCandidateIngestText(candidate = {}) {
  const evidence = Array.isArray(candidate.sourceEvidence) ? candidate.sourceEvidence : [];
  const sourceMaterials = buildCandidateSourceMaterialBlocks(candidate);
  const verificationIssues = buildCandidateVerificationIssues(candidate);
  const cumulativeOnly = isCumulativeFundingAmount(candidate);
  const fundingRound = cumulativeOnly ? "" : cleanOptionalValue(candidate.fundingRound);
  const fundingAmount = cumulativeOnly ? "" : cleanOptionalValue(candidate.fundingAmount);
  const fundingDate = cumulativeOnly ? "" : cleanOptionalValue(formatStandardTime(candidate.fundingDate));
  const investors = cumulativeOnly ? "" : cleanOptionalValue(candidate.investors);
  return [
    `公司名称：${candidate.nameEn || candidate.companyName || ""}`,
    candidate.website ? `官网：${candidate.website}` : "",
    candidate.oneLinerEn ? `英文一句话：${candidate.oneLinerEn}` : "",
    candidate.oneLinerZh ? `中文一句话：${candidate.oneLinerZh}` : "",
    candidate.descriptionZh ? `中文描述：${candidate.descriptionZh}` : "",
    candidate.headquartersText ? `总部/办公地：${candidate.headquartersText}` : "",
    Array.isArray(candidate.founders) && candidate.founders.length ? `创始人：${candidate.founders.join("、")}` : "",
    fundingRound ? `融资轮次：${fundingRound}` : "",
    fundingAmount ? `融资金额：${fundingAmount}` : "",
    fundingDate ? `融资日期：${fundingDate}` : "",
    investors ? `投资方：${investors}` : "",
    candidate.cumulativeFundingAmount ? `累计融资金额：${cleanOptionalValue(candidate.cumulativeFundingAmount)}` : "",
    verificationIssues.length ? "US雷达核验问题：" : "",
    ...verificationIssues.map((issue, index) => `${index + 1}. ${issue}`),
    candidate.sourceTitle ? `发现来源标题：${candidate.sourceTitle}` : "",
    candidate.sourceUrl ? `发现来源链接：${candidate.sourceUrl}` : "",
    sourceMaterials.length ? "原始来源正文：" : "",
    ...sourceMaterials,
    evidence.length ? "字段证据：" : "",
    ...evidence.slice(0, 20).map((item, index) => {
      const value = cleanEvidenceValue(item.value);
      const source = cleanOptionalValue(item.sourceUrl || item.sourceTitle);
      const strength = cleanOptionalValue(item.sourceStrength) || "未标注";
      if (!value && !source) return "";
      return `[E${index + 1}] ${item.field}: ${value}\n来源：${source || "未标注"}\n强度：${strength}`;
    })
  ].filter(Boolean).join("\n");
}

function buildCandidateSourceMaterialBlocks(candidate = {}) {
  const blocks = [];
  const seen = new Set();
  function addBlock(title, url, text, strength = "") {
    if (!isUsableOriginalSource({ title, url, text, strength })) return;
    const body = String(text || "").replace(/\s+/g, " ").trim();
    const key = String(url || title || body).toLowerCase();
    if (!body || seen.has(key)) return;
    seen.add(key);
    blocks.push([
      `--- 来源 ${blocks.length + 1}${title ? `：${title}` : ""} ---`,
      url ? `URL：${url}` : "",
      strength ? `来源强度：${strength}` : "",
      body.slice(0, 6000)
    ].filter(Boolean).join("\n"));
  }
  addBlock(candidate.sourceTitle || "发现来源", candidate.sourceUrl || "", candidate.sourceExcerpt || candidate.sourceSummary || "", candidate.sourceStrength || "");
  for (const item of Array.isArray(candidate.sourceMaterials) ? candidate.sourceMaterials : []) {
    addBlock(item.sourceTitle || "抓取来源", item.sourceUrl || "", item.text || item.rawText || item.excerpt || "", item.sourceStrength || "");
  }
  for (const item of Array.isArray(candidate.sourceExcerpts) ? candidate.sourceExcerpts : []) {
    addBlock(item.sourceTitle || "来源摘录", item.sourceUrl || "", item.excerpt || "", item.sourceStrength || "");
  }
  return blocks.slice(0, 8);
}

function buildCandidateSupportingSources(candidate = {}) {
  const sources = [];
  const seen = new Set();
  function addSource(title, url, text, strength = "") {
    if (!isUsableOriginalSource({ title, url, text, strength })) return;
    const body = String(text || "").replace(/\s+/g, " ").trim();
    const path = String(url || "").trim();
    const key = String(path || title || body).toLowerCase();
    if (!key || seen.has(key)) return;
    seen.add(key);
    sources.push({
      title: title || path || "US 雷达补充来源",
      path,
      originalPath: path,
      text: body,
      channel: "US雷达",
      sourceType: "US公司雷达来源",
      sourcePriority: strength || ""
    });
  }
  addSource(candidate.sourceTitle || "发现来源", candidate.sourceUrl || "", candidate.sourceExcerpt || candidate.sourceSummary || "", candidate.sourceStrength || "");
  for (const item of Array.isArray(candidate.sourceMaterials) ? candidate.sourceMaterials : []) {
    addSource(item.sourceTitle || "抓取来源", item.sourceUrl || "", item.text || item.rawText || item.excerpt || "", item.sourceStrength || "");
  }
  for (const item of Array.isArray(candidate.sourceExcerpts) ? candidate.sourceExcerpts : []) {
    addSource(item.sourceTitle || "来源摘录", item.sourceUrl || "", item.excerpt || "", item.sourceStrength || "");
  }
  return sources
    .filter((source) => String(source.text || source.path || "").trim())
    .slice(0, 8);
}

function isUsableOriginalSource({ title = "", url = "", text = "", strength = "" } = {}) {
  const body = String(text || "").replace(/\s+/g, " ").trim();
  const sourceUrl = String(url || "").trim();
  const sourceTitle = String(title || "").trim();
  if (!sourceUrl || !body) return false;
  if (String(strength || "").toLowerCase() === "weak") return false;
  if (body.length < 80 && !/\b(raises?|raised|funding|financing|series\s+[a-f]|seed|led by|investors?)\b/i.test(body)) return false;
  if (isBlockedOrNoiseSource(sourceUrl, sourceTitle, body)) return false;
  return true;
}

function isBlockedOrNoiseSource(url = "", title = "", text = "") {
  let host = "";
  try {
    host = new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return true;
  }
  if (!host) return true;
  if (/\.(cn)$/.test(host)) return true;
  if (/(baidu|zhihu|iciba|cbinsights|4399|7k7k|fandom|harrypotter|autotrader|one\.one\.one\.one|nhl\.com|nih\.gov|dominos|u\.gg|leagueoflegends|mobalytics|mobafire)/i.test(host)) return true;
  const value = `${title} ${text}`;
  if (/\b(captcha|access denied|forbidden|page unavailable|document is empty|crawl4ai error|enable javascript|login with google|forgot password)\b/i.test(value)) return true;
  return false;
}

function buildCandidateVerificationIssues(candidate = {}) {
  const issues = [];
  if (candidate.candidateName && candidate.nameEn && candidate.candidateName !== candidate.nameEn) {
    issues.push(`候选原始名称「${candidate.candidateName}」已规整为「${candidate.nameEn}」，需要核验正式英文名。`);
  }
  if (!candidate.website) issues.push("官网/domain 未核验。");
  const summary = candidate.enrichmentSummary || {};
  const sourceCount = Number(summary.sourceCount || (Array.isArray(candidate.sourceUrls) ? candidate.sourceUrls.length : candidate.sourceUrl ? 1 : 0));
  const strongSources = Number(summary.strongSources || 0);
  if (sourceCount < 2) issues.push(`独立来源不足：当前 ${sourceCount || 0} 个来源。`);
  if (strongSources < 1) issues.push(`强来源不足：当前 ${strongSources || 0} 个强来源。`);
  if (/^(not_target_company|identity_mismatch|not_operating_company|non_company)$/i.test(String(candidate.failureCategory || ""))
    || /非目标公司|实体不匹配|非运营公司|不是运营公司|非企业融资|投资机构募基金|基金募资|融资主体不清/i.test([candidate.enrichmentError, candidate.sourceExcerpt, candidate.headquartersText].filter(Boolean).join(" "))) {
    issues.push("存在非目标公司、实体混淆或非企业融资信号，需要核验是否应进入海外公司目录。");
  }
  return issues;
}

function cleanOptionalValue(value = "") {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (!text || /^(?:未披露|暂无|未知|不详|N\/A|NA|-|—)$/i.test(text)) return "";
  return text;
}

function cleanEvidenceValue(value) {
  if (Array.isArray(value)) return value.map(cleanOptionalValue).filter(Boolean).join("、");
  return cleanOptionalValue(value);
}

function formatStandardTime(value = "") {
  const text = String(value || "").trim();
  if (!text) return "";
  const timestamp = Date.parse(text);
  if (!Number.isFinite(timestamp) || !/[T:]/.test(text)) return text;
  const date = new Date(timestamp);
  const pad = (number) => String(number).padStart(2, "0");
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())} UTC`;
}

module.exports = {
  buildCandidateIngestPayload,
  buildCandidateIngestText,
  buildCandidateSourceMaterialBlocks,
  buildCandidateSupportingSources,
  buildCandidateVerificationIssues,
  formatStandardTime
};
