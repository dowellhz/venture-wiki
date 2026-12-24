const {
  buildUsCompanyFinancingRounds,
  buildFundingText,
  cleanUsCompanyOptionalValue,
  hasConfirmedShareholders,
  normalizeShareholderList,
  resolveUsCompanyInvestmentField
} = require("./profile-core-sections.js");
const { cleanBasicInfoFieldValue } = require("../shared-company/company-intro-basic-info.js");

function preserveUsCompanyProfileExtras(base = {}, source = {}) {
  const baseBasicInfo = base?.basicInfo || {};
  const sourceBasicInfo = source?.basicInfo || {};
  const basicInfo = cleanObject({
    ...baseBasicInfo,
    ...(baseBasicInfo.CEO ? {} : (sourceBasicInfo.CEO ? { CEO: sourceBasicInfo.CEO } : {}))
  });
  const sourceFounderContent = source?.foundingTeam?.content || "";
  const shouldUseSourceFounderContent = sourceFounderContent
    && (!base?.foundingTeam?.content || hasFounderProfileDetails(sourceFounderContent));
  return {
    ...(base || {}),
    ...(Object.keys(basicInfo).length ? { basicInfo } : {}),
    ...(shouldUseSourceFounderContent ? { foundingTeam: { ...(base?.foundingTeam || {}), content: sourceFounderContent } } : {}),
    ...(source?.ownership ? { ownership: source.ownership } : {})
  };
}

function normalizeUsCompanyIntroFinancingData(companyIntroData = {}, candidate = {}) {
  if (!hasUsCompanyFinancingInput(candidate)) return companyIntroData || {};
  const rounds = buildUsCompanyFinancingRounds(candidate);
  const latestEvent = latestFinancingEvent(rounds);
  const latestRound = cleanUsCompanyOptionalValue(candidate.fundingRound)
    || cleanUsCompanyOptionalValue(latestEvent?.round)
    || cleanUsCompanyOptionalValue(companyIntroData?.financing?.latestRound);
  const amount = cleanUsCompanyOptionalValue(candidate.fundingAmount)
    || cleanUsCompanyOptionalValue(latestEvent?.amount)
    || cleanUsCompanyOptionalValue(companyIntroData?.financing?.amount);
  const cumulativeAmount = cleanUsCompanyOptionalValue(candidate.cumulativeFundingAmount)
    || cleanUsCompanyOptionalValue(companyIntroData?.financing?.cumulativeAmount);
  const investors = cleanUsCompanyOptionalValue(candidate.investors)
    || cleanUsCompanyOptionalValue(latestEvent?.investors)
    || cleanUsCompanyOptionalValue(companyIntroData?.financing?.investors);
  const content = cleanUsCompanyOptionalValue(buildFundingText(candidate)) || cleanUsCompanyOptionalValue(companyIntroData?.financing?.content);
  const financing = {
    ...(companyIntroData?.financing || {}),
    latestRound,
    amount,
    cumulativeAmount,
    investors,
    rounds,
    content
  };
  return {
    ...(companyIntroData || {}),
    financing: cleanObject(financing)
  };
}

function latestFinancingEvent(rounds = []) {
  return Array.isArray(rounds) && rounds.length ? rounds.at(-1) : null;
}

function hasUsCompanyFinancingInput(candidate = {}) {
  return Boolean(
    candidate.fundingDate
    || candidate.fundingRound
    || candidate.fundingAmount
    || candidate.cumulativeFundingAmount
    || candidate.investors
    || candidate.valuation
    || candidate.useOfFunds
    || (Array.isArray(candidate.fundingEvents) && candidate.fundingEvents.length)
  );
}

function buildUsCompanyIntroData(company = {}, sections = {}) {
  const rounds = buildUsCompanyFinancingRounds(company);
  const intro = company.companyIntroData || {};
  return {
    ...intro,
    oneLine: { ...(intro.oneLine || {}), content: first(company.oneLinerZh, company.summary, company.oneLinerEn) },
    basicInfo: buildBasicInfo(company, sections),
    foundingTeam: { ...(intro.foundingTeam || {}), content: resolveFounderTeamContent(company) },
    positioning: { ...(intro.positioning || {}), content: first(intro.positioning?.content, sections["公司定位"]) },
    products: { ...(intro.products || {}), content: first(sections["产品与服务"], intro.products?.content, sections["核心业务"]) },
    technology: { ...(intro.technology || {}), content: first(intro.technology?.content, sections["技术与能力"]) },
    businessModel: { ...(intro.businessModel || {}), content: first(intro.businessModel?.content, sections["商业模式"]) },
    market: { ...(intro.market || {}), content: first(intro.market?.content, sections["市场与行业"]) },
    customers: { ...(intro.customers || {}), content: first(intro.customers?.content, sections["客户与案例"]) },
    progress: cleanObject({ ...(intro.progress || {}), overall: first(intro.progress?.overall, sections["经营进展"]) }),
    financing: buildIntroFinancing(company, rounds),
    ...buildOwnership(company)
  };
}

function buildBasicInfo(company, sections) {
  const existingBasicInfo = company.companyIntroData?.basicInfo || {};
  return cleanObject({
    公司名称: company.title || company.nameEn || company.companyName || existingBasicInfo.公司名称 || "",
    CEO: existingBasicInfo.CEO || company.ceo || company.aiNormalization?.ceo || "",
    成立时间: existingBasicInfo.成立时间 || "",
    总部地址: company.headquartersText || existingBasicInfo.总部地址 || existingBasicInfo.总部 || "",
    所属行业: readIndustryText(company, sections),
    公司阶段: cleanUsCompanyOptionalValue(normalizeUsCompanyStage(company.fundingRound || existingBasicInfo.公司阶段 || "")),
    "官网 / 产品链接": company.website || existingBasicInfo["官网 / 产品链接"] || existingBasicInfo.官网 || ""
  });
}

function buildIntroFinancing(company, rounds) {
  const current = company.companyIntroData?.financing || {};
  return {
    ...current,
    latestRound: cleanUsCompanyOptionalValue(company.fundingRound),
    amount: cleanUsCompanyOptionalValue(company.fundingAmount),
    cumulativeAmount: first(
      cleanUsCompanyOptionalValue(company.cumulativeFundingAmount),
      cleanUsCompanyOptionalValue(current.cumulativeAmount)
    ),
    investors: cleanUsCompanyOptionalValue(company.investors),
    rounds,
    content: cleanUsCompanyOptionalValue(buildFundingText(company))
  };
}

function buildOwnership(company) {
  if (!hasConfirmedShareholders(company)) return {};
  return { ownership: { shareholders: normalizeShareholderList(company.shareholders) } };
}

function first(...values) {
  return values.find((value) => String(value || "").trim()) || "";
}

function normalizeUsCompanyFounders(candidate = {}) {
  const values = Array.isArray(candidate.founders) && candidate.founders.length
    ? candidate.founders
    : (Array.isArray(candidate.aiNormalization?.founders) && candidate.aiNormalization.founders.length
        ? candidate.aiNormalization.founders
        : [
            ...(Array.isArray(candidate.founderProfiles) ? candidate.founderProfiles.map((item) => item.name) : []),
            ...(Array.isArray(candidate.aiNormalization?.founderProfiles) ? candidate.aiNormalization.founderProfiles.map((item) => item.name) : [])
          ]);
  return cleanPersonNameList(values);
}

function normalizeUsCompanyFounderProfiles(candidate = {}, founders = []) {
  const values = [
    ...(Array.isArray(candidate.founderProfiles) ? candidate.founderProfiles : []),
    ...(Array.isArray(candidate.aiNormalization?.founderProfiles) ? candidate.aiNormalization.founderProfiles : [])
  ];
  const byName = new Map();
  const orderedKeys = [];
  for (const item of values) {
    const name = cleanProfileText(item?.name, 100);
    if (!name) continue;
    const key = name.toLowerCase();
    const profile = {
      name,
      role: cleanProfileText(item?.role, 120),
      backgroundZh: cleanProfileText(item?.backgroundZh, 260),
      sourceUrl: cleanProfileText(item?.sourceUrl, 500)
    };
    if (!byName.has(key)) orderedKeys.push(key);
    if (!byName.has(key) || founderProfileScore(profile) > founderProfileScore(byName.get(key))) byName.set(key, profile);
  }
  for (const founder of Array.isArray(founders) ? founders : []) {
    const name = cleanProfileText(founder, 100);
    const key = name.toLowerCase();
    if (!name || byName.has(key)) continue;
    orderedKeys.push(key);
    byName.set(key, { name, role: "", backgroundZh: "", sourceUrl: "" });
  }
  return orderedKeys.map((key) => byName.get(key)).filter(Boolean).slice(0, 12);
}

function founderProfileScore(profile = {}) {
  const role = cleanProfileText(profile.role, 120);
  const background = cleanProfileText(profile.backgroundZh, 260);
  const sourceUrl = cleanProfileText(profile.sourceUrl, 500);
  return (background ? 20 + Math.min(background.length, 180) : 0)
    + (role ? 10 + Math.min(role.length, 80) : 0)
    + (sourceUrl ? 5 : 0);
}

function buildFounderTeamContent(company = {}) {
  const profiles = Array.isArray(company.founderProfiles) ? company.founderProfiles : [];
  const profileLines = profiles
    .map(formatFounderProfile)
    .filter(Boolean);
  if (profileLines.length) return profileLines.join("\n");
  return Array.isArray(company.founders) ? company.founders.join("、") : "";
}

function resolveFounderTeamContent(company = {}) {
  const existing = String(company.companyIntroData?.foundingTeam?.content || "").trim();
  const generated = buildFounderTeamContent(company);
  if (!generated) return existing;
  if (!existing) return generated;
  if (hasFounderProfileDetails(generated)) return generated;
  return existing;
}

function hasFounderProfileDetails(value = "") {
  return String(value || "").includes("：") || String(value || "").includes(":");
}

function formatFounderProfile(profile = {}) {
  const name = cleanProfileText(profile.name, 100);
  if (!name) return "";
  const detail = [cleanProfileText(profile.role, 120), cleanProfileText(profile.backgroundZh, 260)].filter(Boolean).join("；");
  return detail ? `${name}：${detail}` : name;
}

function cleanProfileText(value = "", maxLength = 260) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, maxLength);
}

function cleanPersonNameList(values = []) {
  const seen = new Set();
  const names = [];
  for (const value of Array.isArray(values) ? values : []) {
    const name = cleanPersonName(value);
    const key = name.toLowerCase();
    if (!name || seen.has(key)) continue;
    seen.add(key);
    names.push(name);
  }
  return names.slice(0, 12);
}

function cleanPersonName(value = "") {
  const text = String(value || "")
    .replace(/\([^)]*\)/g, "")
    .replace(/\b(?:CEO|Chief Executive Officer|co-?founder|founder)\b/ig, "")
    .replace(/\s+/g, " ")
    .replace(/^[,;:：\s]+|[,;:：\s]+$/g, "")
    .trim();
  if (!/^[A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){1,3}$/.test(text)) return "";
  return text;
}

function readIndustryText(company = {}, _sections = {}) {
  return cleanUsCompanyIndustryText(resolveUsCompanyInvestmentField(company));
}

function cleanUsCompanyIndustryText(value = "") {
  let text = String(value || "")
    .replace(/\s+/g, " ")
    .replace(/(?:所属行业|行业|赛道|一级投资领域|二级投资领域|一级类目|二级类目)\s*[：:]\s*/g, "")
    .replace(/(?:；|;)\s*(?:一级投资领域|二级投资领域|一级类目|二级类目)\s*[：:]\s*/g, "、")
    .replace(/[；;]\s*/g, "、")
    .replace(/\s*、\s*/g, "、")
    .replace(/\s*，\s*/g, "、")
    .replace(/[；;。]\s*$/g, "")
    .trim();
  if (!text || /^(未披露|暂无|未知|不详|N\/A)$/i.test(text)) return "";
  if (/^(一级投资领域|二级投资领域|一级类目|二级类目)\b/.test(text)) return "";
  text = text
    .split("、")
    .map((item) => item.trim())
    .filter((item) => item && !/^(所属行业|行业|赛道|投资领域|一级投资领域|二级投资领域|一级类目|二级类目)$/.test(item))
    .join("、");
  if (!text) return "";
  if (text.length > 80) text = text.slice(0, 80).replace(/[、，,;；]\s*[^、，,;；]*$/, "").trim();
  return text;
}

function normalizeUsCompanyStage(value = "") {
  return cleanBasicInfoFieldValue("公司阶段", value);
}

function cleanObject(value = {}) {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => {
    if (item === null || item === undefined) return false;
    if (typeof item === "string") return cleanUsCompanyOptionalValue(item);
    if (Array.isArray(item)) return item.length;
    if (typeof item === "object") return Object.keys(item).length;
    return true;
  }));
}

module.exports = {
  buildUsCompanyIntroData,
  normalizeUsCompanyFounders,
  normalizeUsCompanyFounderProfiles,
  normalizeUsCompanyIntroFinancingData,
  preserveUsCompanyProfileExtras
};
