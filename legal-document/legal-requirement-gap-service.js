"use strict";

function createLegalRequirementGapService() {
  function analyze({ question = "", hits = [], files = [] } = {}) {
    const jurisdictionCounts = summarizeJurisdictions(files);
    const text = `${question} ${hits.map((hit) => `${hit.sectionNumber || ""} ${hit.sectionTitle || ""} ${hit.text || ""} ${hit.quote || ""}`).join(" ")}`.toLowerCase();
    const requirements = buildRequirements({ text, jurisdictionCounts });
    const covered = [];
    const missing = [];
    for (const requirement of requirements) {
      if (requirement.patterns.some((pattern) => pattern.test(text))) covered.push(requirement);
      else missing.push(requirement);
    }
    const factualSubjects = extractFactualSubjects(question);
    const factQueries = buildFactualQueries({ question, subjects: factualSubjects, jurisdictionCounts });
    const requirementQueries = buildRequirementQueries({ question, missing, jurisdictionCounts });
    const queries = dedupeQueries([...factQueries, ...requirementQueries]).slice(0, 4);
    return {
      issue: inferIssue({ question, jurisdictionCounts }),
      factualSubjects,
      requirements: requirements.map(toRequirementSummary),
      covered: covered.map(toRequirementSummary),
      missing: missing.map(toRequirementSummary),
      queries
    };
  }

  return { analyze };
}

function buildRequirements({ text = "", jurisdictionCounts = {} } = {}) {
  const requirements = [];
  if (shouldUseUsRequirements(text, jurisdictionCounts)) {
    requirements.push(
      requirement("us-person", "投资主体是否为 U.S. person", [/u\.s\. person/i, /united states person/i]),
      requirement("covered-foreign-person", "目标是否为 covered foreign person", [/covered foreign person/i]),
      requirement("country-of-concern", "目标是否涉及 country of concern", [/country of concern/i, /china|chinese|中国/i]),
      requirement("covered-transaction", "交易是否属于 covered transaction", [/covered transaction/i]),
      requirement("covered-activity", "目标业务是否属于 covered activity", [/covered activity/i, /artificial intelligence systems?/i, /ai systems?/i]),
      requirement("notifiable-transaction", "是否构成 notifiable transaction", [/notifiable transaction/i, /notice|notification/i]),
      requirement("prohibited-transaction", "是否构成 prohibited transaction", [/prohibited transaction/i]),
      requirement("excepted-transaction", "是否存在 excepted transaction 例外", [/excepted transaction/i, /exception/i])
    );
  }
  if (shouldUseCnRequirements(text, jurisdictionCounts)) {
    requirements.push(
      requirement("cn-foreign-investment", "是否涉及外商投资准入或负面清单", [/外商投资|负面清单|准入/i]),
      requirement("cn-security-review", "是否触发外商投资安全审查", [/安全审查/i]),
      requirement("cn-data-export", "是否涉及数据出境或重要数据", [/数据出境|重要数据|个人信息出境/i]),
      requirement("cn-ai-filing", "是否涉及算法或生成式人工智能备案", [/算法备案|生成式人工智能|备案/i])
    );
  }
  return dedupeByKey(requirements);
}

function buildRequirementQueries({ question = "", missing = [], jurisdictionCounts = {} } = {}) {
  return missing.slice(0, 4).map((item) => {
    const query = queryForRequirement(item.key, question, jurisdictionCounts);
    return query ? {
      key: `legal-gap-${item.key}`,
      section: item.label,
      query,
      purpose: `补齐法律判断要件：${item.label}`
    } : null;
  }).filter(Boolean);
}

function buildFactualQueries({ subjects = [], jurisdictionCounts = {} } = {}) {
  return subjects.slice(0, 2).map((subject) => {
    const hasUs = Number(jurisdictionCounts.us || 0) > 0;
    const suffix = hasUs
      ? " artificial intelligence robotics products military surveillance government end use 31 CFR Part 850"
      : " 人工智能 机器人 产品 军事 监控 监管";
    return {
      key: `fact-subject-${stableKey(subject)}`,
      section: `事实主体：${subject}`,
      query: `${subject}${suffix}`,
      purpose: `补齐事实主体背景：${subject}`
    };
  });
}

function extractFactualSubjects(question = "") {
  const text = String(question || "");
  const subjects = [];
  const chinesePattern = /([\u4e00-\u9fffA-Za-z0-9·]{2,30}(?:科技|机器人|智能|股份|集团|公司|有限))/g;
  for (const match of text.matchAll(chinesePattern)) {
    const subject = cleanSubject(match[1]);
    if (isUsefulSubject(subject)) subjects.push(subject);
  }
  const englishPattern = /\b([A-Z][A-Za-z0-9&.-]{2,}(?:\s+(?:AI|Robotics|Technologies|Technology|Tech|Inc|Corp|Ltd|LLC|Labs|Systems)){0,3})\b/g;
  for (const match of text.matchAll(englishPattern)) {
    const subject = cleanSubject(match[1]);
    if (isUsefulSubject(subject)) subjects.push(subject);
  }
  return Array.from(new Set(subjects)).slice(0, 3);
}

function cleanSubject(value = "") {
  return String(value || "")
    .replace(/^.*(?:投资|收购|并购|入股|投向|投给)(?=.{2,})/, "")
    .replace(/^[的对给把将于在和及或]+/, "")
    .replace(/[，。；、,.!?！？;:："'“”‘’（）()【】\[\]]+$/g, "")
    .trim();
}

function isUsefulSubject(subject = "") {
  const text = String(subject || "").trim();
  if (text.length < 2 || text.length > 40) return false;
  return ![
    "中国AI公司",
    "中国人工智能公司",
    "美国法律",
    "中国法律",
    "美元基金",
    "美元机构"
  ].includes(text.replace(/\s+/g, ""));
}

function queryForRequirement(key, question = "", jurisdictionCounts = {}) {
  const q = String(question || "");
  const hasUs = Number(jurisdictionCounts.us || 0) > 0 || /美国|美元|u\.?s\.?|united states|31 cfr|cfius|treasury/i.test(q);
  const hasAi = /ai|人工智能|模型|算力|artificial intelligence|compute/i.test(q);
  const hasChina = /中国|china|chinese/i.test(q);
  const usBase = "31 CFR Part 850 Treasury outbound investment";
  const ai = hasAi ? " artificial intelligence systems covered activity" : "";
  const china = hasChina ? " China country of concern covered foreign person" : "";
  const queries = {
    "us-person": `${usBase} U.S. person United States person definition`,
    "covered-foreign-person": `${usBase} covered foreign person definition${china}`,
    "country-of-concern": `${usBase} country of concern China definition`,
    "covered-transaction": `${usBase} covered transaction definition investment equity joint venture${china}`,
    "covered-activity": `${usBase} covered activity${ai || " national security technologies products"}`,
    "notifiable-transaction": `${usBase} notifiable transaction notice notification${ai}${china}`,
    "prohibited-transaction": `${usBase} prohibited transaction${ai}${china}`,
    "excepted-transaction": `${usBase} excepted transaction exception definition`,
    "cn-foreign-investment": "外商投资 负面清单 人工智能 准入",
    "cn-security-review": "外商投资 安全审查 人工智能",
    "cn-data-export": "数据出境 安全评估 人工智能 公司",
    "cn-ai-filing": "生成式人工智能 算法备案 管理规定"
  };
  if (!hasUs && key.startsWith("us-")) return "";
  return queries[key] || "";
}

function inferIssue({ question = "", jurisdictionCounts = {} } = {}) {
  if (Number(jurisdictionCounts.us || 0) > 0 || /美国|美元|31 cfr|treasury|u\.?s\.?/i.test(question)) return "美国法律要求补搜";
  if (Number(jurisdictionCounts.cn || 0) > 0 || /中国|境内|外商投资|数据出境|算法/i.test(question)) return "中国法律要求补搜";
  return "法律要求补搜";
}

function shouldUseUsRequirements(text = "", jurisdictionCounts = {}) {
  return Number(jurisdictionCounts.us || 0) > 0 || /美国|美元|u\.?s\.?|united states|31 cfr|treasury|cfius|ofac|china|country of concern/i.test(text);
}

function shouldUseCnRequirements(text = "", jurisdictionCounts = {}) {
  return Number(jurisdictionCounts.cn || 0) > 0 || /中国|境内|外商投资|数据出境|算法|生成式人工智能|安全审查/i.test(text);
}

function requirement(key, label, patterns = []) {
  return { key, label, patterns };
}

function toRequirementSummary(item = {}) {
  return { key: item.key, label: item.label };
}

function summarizeJurisdictions(files = []) {
  return files.reduce((counts, file) => {
    const key = file.jurisdiction === "us" ? "us" : "cn";
    counts[key] = (counts[key] || 0) + 1;
    return counts;
  }, { cn: 0, us: 0 });
}

function dedupeByKey(items = []) {
  const seen = new Set();
  return items.filter((item) => {
    if (!item?.key || seen.has(item.key)) return false;
    seen.add(item.key);
    return true;
  });
}

function dedupeQueries(items = []) {
  const seen = new Set();
  return items.filter((item) => {
    const key = `${item?.key || ""}\n${item?.query || ""}`;
    if (!item?.query || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function stableKey(value = "") {
  let hash = 0;
  for (const char of String(value || "")) hash = ((hash << 5) - hash + char.charCodeAt(0)) | 0;
  return Math.abs(hash).toString(36);
}

module.exports = {
  createLegalRequirementGapService,
  buildFactualQueries,
  buildRequirementQueries,
  extractFactualSubjects,
  queryForRequirement
};
