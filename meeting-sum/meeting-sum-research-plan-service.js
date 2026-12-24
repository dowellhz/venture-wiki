"use strict";

const MAX_QUERIES = 24;
const MAX_TECHNOLOGIES = 6;
const TECHNOLOGY_TYPES = new Set([
  "inference_engine",
  "model",
  "algorithm",
  "platform",
  "hardware",
  "other"
]);

function createMeetingSumResearchPlanService() {
  function buildPlan({ identity = {}, technologies = [], request = {} } = {}) {
    const identityResolved = Boolean(
      !identity.ambiguous
      && Number(identity.confidence || 0) >= 0.7
      && (identity.canonicalName || identity.legalName)
    );
    const company = [
      identity.canonicalName,
      identity.legalName,
      request.requestedCompanyName,
      ...(identity.candidateNames || [])
    ].map(safePublicSeed).find(Boolean) || "";
    const aliases = uniqueStrings([
      identity.legalName,
      identity.englishName,
      ...(identity.aliases || []),
      request.requestedCompanyName
    ]).map(safePublicSeed).filter(Boolean).slice(0, 3);
    const normalizedTechnologies = normalizeTechnologies(technologies).slice(0, MAX_TECHNOLOGIES);
    const companyQueries = company && identityResolved ? buildCompanyQueries(company, aliases) : [];
    const technologyQueries = normalizedTechnologies
      .flatMap((technology) => buildTechnologyQueries(identityResolved ? company : "", technology));
    const peerBusinessModelQueries = buildPeerBusinessModelQueries(
      identityResolved ? company : "",
      normalizedTechnologies
    );
    const focusAnchor = identityResolved
      ? company
      : normalizedTechnologies[0]?.name || company;
    const focusQueries = buildFocusQueries(focusAnchor, request.focusTopics, request.knownFacts);
    const identityQueries = identityResolved || !company
      ? []
      : buildIdentityResolutionQueries(company, aliases, normalizedTechnologies);
    const subject = company
      || normalizedTechnologies[0]?.name
      || safePublicSeed(request.focusTopics?.[0]);
    return {
      subject,
      identityResolved,
      identityQueries,
      companyQueries,
      technologyQueries,
      peerBusinessModelQueries,
      focusQueries,
      queries: dedupeQueries([
        ...identityQueries,
        ...focusQueries,
        ...peerBusinessModelQueries,
        ...companyQueries,
        ...technologyQueries
      ]).slice(0, MAX_QUERIES),
      technologies: normalizedTechnologies,
      gaps: subject ? identityResolved ? [] : [{
        domain: "identity",
        severity: "high",
        reason: "目标公司身份仍需通过公开资料确认；已继续执行实体确认和公司研究。"
      }] : [{
        domain: "identity",
        severity: "high",
        reason: "未从指令或 PDF 中获得可安全用于公开检索的公司、技术或主题。"
      }]
    };
  }

  return { buildPlan };
}

function buildIdentityResolutionQueries(company, aliases = [], technologies = []) {
  const technologyAnchors = technologies.slice(0, 2).map((item) => item.name).filter(Boolean);
  return [
    ...technologyAnchors.map((technology, index) => queryRecord(
      `identity:technology:${index + 1}`,
      `"${company}" "${technology}" 公司 团队 产品`
    )),
    queryRecord("identity:registry", `"${company}" 公司 官网 工商 法定全称`),
    queryRecord("identity:team", `"${company}" 创始人 团队 产品 融资`),
    ...aliases.filter((alias) => alias !== company).slice(0, 2)
      .map((alias, index) => queryRecord(`identity:alias:${index + 1}`, `"${company}" "${alias}"`))
  ];
}

function buildCompanyQueries(company, aliases = []) {
  const identitySeeds = uniqueStrings([company, ...aliases]).slice(0, 2);
  return [
    queryRecord("company_identity", `${company} 官网 公司 简介 成立 总部`),
    queryRecord("leadership", `${company} 创始人 CEO 核心团队 履历`),
    queryRecord("products", `${company} 产品 服务 客户 案例 官网`),
    queryRecord("business_model", `${company} 商业模式 收费 客户 销售`),
    queryRecord("funding", `${company} 融资 投资方 金额 估值`),
    queryRecord("operations", `${company} 收入 ARR 客户数 订单 经营`),
    queryRecord("risks", `${company} 诉讼 处罚 合规 风险`),
    ...identitySeeds.slice(1).map((alias) => queryRecord("identity_alias", `${company} ${alias} 公司`))
  ];
}

function buildTechnologyQueries(company, technology) {
  const subject = [company, technology.name].filter(Boolean).join(" ");
  const comparisonTargets = technology.comparisonTargets.slice(0, 4).join(" ");
  const queries = [
    queryRecord(`technology:${technology.key}:principle`, `${subject} 技术 原理 架构 官网 文档`),
    queryRecord(
      `technology:${technology.key}:evidence`,
      `${subject} ${comparisonTargets} 论文 专利 标准 GitHub benchmark 测试方法`
    ),
    queryRecord(
      `technology:${technology.key}:alternatives`,
      `${technology.name} ${comparisonTargets} 替代技术 竞品 性能 对比`
    )
  ];
  if (technology.technologyType === "inference_engine") {
    queries.push(queryRecord(
      `technology:${technology.key}:industry`,
      `${technology.name} 推理引擎 行业格局 架构 benchmark 模型 芯片生态 开源 竞品`
    ));
  }
  return queries;
}

function buildPeerBusinessModelQueries(company, technologies = []) {
  const inferenceEngines = technologies
    .filter((technology) => technology.technologyType === "inference_engine")
    .slice(0, 2);
  return [
    ...(company ? [queryRecord(
      "business_model_peers",
      `${company} 同类公司 竞品 商业模式 收费 开源商业化 软件许可 云服务 私有化部署`
    )] : []),
    ...inferenceEngines.map((technology) => queryRecord(
      `business_model_peers:${technology.key}`,
      `${technology.name} 推理引擎 同类产品 公司 商业模式 开源 商业化 云服务 软件许可 私有化部署`
    ))
  ];
}

function buildFocusQueries(company, focusTopics = [], knownFacts = []) {
  return uniqueStrings([...(focusTopics || []), ...(knownFacts || [])])
    .map(safePublicSeed)
    .filter(Boolean)
    .slice(0, 4)
    .map((topic, index) => queryRecord(`requested_focus:${index + 1}`, [company, topic].filter(Boolean).join(" ")));
}

function normalizeTechnologies(values = []) {
  const rows = Array.isArray(values) ? values : [];
  return [...new Map(rows.map((item, index) => {
    const name = safeTechnologySeed(item?.name || item?.technology || item);
    const key = safeKey(item?.key || name || `technology-${index + 1}`);
    return [name.toLowerCase(), {
      key,
      name,
      aliases: uniqueStrings(item?.aliases).map(safeTechnologySeed).filter(Boolean),
      technologyType: TECHNOLOGY_TYPES.has(item?.technologyType) ? item.technologyType : "",
      comparisonTargets: uniqueStrings(item?.comparisonTargets)
        .map(safeTechnologySeed)
        .filter(Boolean)
        .slice(0, 6),
      claimIds: uniqueStrings(item?.claimIds)
    }];
  }).filter(([name]) => name)).values()];
}

function queryRecord(section, query) {
  const normalized = String(query || "").replace(/\s+/g, " ").trim();
  return {
    key: `meeting-sum-${safeKey(section)}`,
    section,
    query: normalized
  };
}

function dedupeQueries(values = []) {
  const byQuery = new Map();
  for (const value of values) {
    const query = String(value?.query || "").replace(/\s+/g, " ").trim();
    if (!query || byQuery.has(query)) continue;
    byQuery.set(query, { ...value, query });
  }
  return [...byQuery.values()];
}

function safePublicSeed(value) {
  const seed = String(value || "").normalize("NFKC").replace(/\s+/g, " ").trim().slice(0, 80);
  if (!seed || containsSensitivePattern(seed)) return "";
  return seed;
}

function safeTechnologySeed(value) {
  const seed = safePublicSeed(value);
  if (!seed || seed.split(/\s+/).length > 10) return "";
  return seed;
}

function containsSensitivePattern(value) {
  return /[\w.+-]+@[\w.-]+\.\w+|\+?\d[\d\s-]{7,}\d|(?:人民币|美元|港元|亿元|万元|估值|收入|营收|合同额)\s*[\d,.]+/i.test(value);
}

function safeKey(value) {
  return String(value || "").normalize("NFKC").toLowerCase()
    .replace(/[^a-z0-9\u3400-\u9fff]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

function uniqueStrings(values = []) {
  const list = Array.isArray(values) ? values : [values];
  return [...new Set(list.map((item) => String(item || "").replace(/\s+/g, " ").trim()).filter(Boolean))];
}

module.exports = {
  MAX_QUERIES,
  createMeetingSumResearchPlanService,
  dedupeQueries,
  buildPeerBusinessModelQueries,
  normalizeTechnologies,
  safePublicSeed,
  safeTechnologySeed
};
