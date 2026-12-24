const { generateCompanyAliases, normalizeCompanyAliases } = require("../../shared-company/company-alias-utils.js");
const {
  cleanPersonName,
  isMissingInfoText,
  isUsableCeoProfileText,
  isUsablePersonName,
  normalizeCeoNames,
  normalizeProfileText,
  normalizeTeamRole,
  splitCompanyNames,
  splitPersonNames
} = require("./person-ceo-name-utils.js");

function buildCompanyNameOptions(company = {}) {
  return Array.from(new Set([
    company.title,
    company.companyIntroData?.basicInfo?.公司名称,
    ...(normalizeCompanyAliases(company.companyAliases || "")),
    ...(normalizeCompanyAliases(company.aliases || "")),
    ...(generateCompanyAliases(company) || [])
  ].flatMap(splitCompanyNames).map((item) => String(item || "").trim()).filter(Boolean)));
}

function extractCeoNames(company = {}) {
  const raw = company.companyIntroData?.basicInfo?.CEO || company.sections?.CEO || "";
  return normalizeCeoNames(splitPersonNames(raw));
}

function buildPersonSeedsForCompany(company = {}, options = {}) {
  const seeds = Array.isArray(options.personSeeds) ? [...options.personSeeds] : [];
  if (!seeds.length) {
    if (Object.hasOwn(options, "ceoNames") && !Array.isArray(options.ceoNames)) {
      throw new TypeError("Explicit CEO names must be an array");
    }
    const explicitCeoNames = Object.hasOwn(options, "ceoNames") ? options.ceoNames : extractCeoNames(company);
    for (const name of normalizeCeoNames(explicitCeoNames)) {
      seeds.push({
        name,
        role: inferCeoRole(company, name) || "CEO",
        source: "ceo",
        sourcePath: "companyIntroData.basicInfo.CEO",
        excerpt: `${company.title || company.companyIntroData?.basicInfo?.公司名称 || "关联公司"} CEO：${name}`
      });
    }
    if (options.includeTeam === true) seeds.push(...extractTeamPersonSeeds(company));
  }
  const seen = new Set();
  return seeds.filter((seed) => {
    const name = cleanPersonName(seed.name);
    const role = normalizeTeamRole(seed.role || "");
    if (!isUsablePersonName(name) || !role) return false;
    const key = `${name}:${role}`;
    if (seen.has(key)) return false;
    seen.add(key);
    seed.name = name;
    seed.role = role;
    return true;
  });
}

function extractTeamPersonSeeds(company = {}) {
  const sources = [
    { path: "companyIntroData.foundingTeam.content", text: company.companyIntroData?.foundingTeam?.content },
    { path: "sections.创始团队", text: company.sections?.创始团队 },
    { path: "sections.核心团队", text: company.sections?.核心团队 },
    { path: "sections.管理团队", text: company.sections?.管理团队 },
    { path: "sections.团队", text: company.sections?.团队 }
  ];
  const seeds = [];
  for (const source of sources) {
    for (const match of extractTeamPersonSeedsFromText(source.text)) {
      seeds.push({
        ...match,
        source: "team",
        sourcePath: source.path,
        excerpt: compactSeedExcerpt(source.text, match.name)
      });
    }
  }
  return seeds;
}

function extractTeamPersonSeedsFromText(value = "") {
  const text = normalizeProfileText(value);
  if (!text || isMissingInfoText(text)) return [];
  const chunks = text
    .replace(/\|/g, " | ")
    .split(/[\n。；;]/)
    .map((item) => item.trim())
    .filter(Boolean);
  const seeds = [];
  const nameRe = "[\\u4e00-\\u9fa5]{2,4}|[A-Z][A-Za-z.'-]*(?:\\s+[A-Z][A-Za-z.'-]*){1,3}";
  const roleRe = "(?:联合创始人兼\\s*CEO|创始人兼\\s*CEO|董事长兼\\s*CEO|联合创始人|创始人|董事长|首席执行官|CEO|CTO|CFO|COO|CMO|CPO|CSO|首席技术官|首席科学家|科学家|总经理|技术负责人|研发负责人|产品负责人)";
  for (const chunk of chunks) {
    const patterns = [
      new RegExp(`(${nameRe})\\s*(?:(?:，|,|\\|)|现任|担任|任|为|是)\\s*(?:公司)?\\s*(${roleRe})`, "gi"),
      new RegExp(`(${roleRe})\\s*(?:[:：为是由\\s]|\\|){0,6}(${nameRe})`, "gi")
    ];
    for (const pattern of patterns) {
      for (const match of chunk.matchAll(pattern)) {
        const first = match[1] || "";
        const second = match[2] || "";
        const firstIsRole = normalizeTeamRole(first);
        const name = firstIsRole ? second : first;
        const role = firstIsRole || normalizeTeamRole(second);
        if (!role) continue;
        if (isUnsupportedTeamSeedContext(chunk, match, name, role)) continue;
        seeds.push({ name: cleanPersonName(name), role });
      }
    }
  }
  return seeds.filter((seed) => isUsablePersonName(seed.name) && seed.role);
}

function isUnsupportedTeamSeedContext(chunk = "", match = [], name = "", role = "") {
  const matchedText = String(match[0] || "");
  const end = Number(match.index || 0) + matchedText.length;
  const suffix = String(chunk || "").slice(end, end + 6);
  if (/创始人/.test(role) && /^[\u4e00-\u9fa5]+发$/.test(String(name || "")) && /^起/.test(suffix)) return true;
  if (/创始人/.test(role) && /^发起/.test(suffix)) return true;
  return false;
}

function compactSeedExcerpt(value = "", name = "") {
  const text = normalizeProfileText(value);
  if (!name || !text.includes(name)) return text.slice(0, 160);
  const index = text.indexOf(name);
  return text.slice(Math.max(0, index - 60), Math.min(text.length, index + 120));
}

function inferCeoRole(company = {}, name = "") {
  const text = [company.sections?.CEO, company.sections?.创始团队, company.sections?.核心团队, company.sections?.管理团队, company.companyIntroData?.foundingTeam?.content]
    .map((item) => String(item || ""))
    .find((item) => item.includes(name)) || "";
  const explicitRole = extractTeamPersonSeedsFromText(text).find((seed) => seed.name === name)?.role;
  if (explicitRole) return explicitRole;
  if (/联合创始人/.test(text) && /CEO|首席执行官/.test(text)) return "联合创始人兼 CEO";
  if (/创始人/.test(text) && /CEO|首席执行官/.test(text)) return "创始人兼 CEO";
  if (/董事长/.test(text) && /CEO|首席执行官/.test(text)) return "董事长兼 CEO";
  return "CEO";
}

function buildCeoProfileText(company = {}, name = "") {
  const candidates = [
    company.sections?.CEO,
    company.companyIntroData?.foundingTeam?.content,
    company.sections?.创始团队,
    company.companyIntroData?.basicInfo?.CEO
  ];
  return candidates
    .map((item) => normalizeProfileText(item))
    .find((item) => isUsableCeoProfileText(item, name)) || "";
}

module.exports = {
  buildCeoProfileText,
  buildCompanyNameOptions,
  buildPersonSeedsForCompany,
  extractCeoNames,
  extractTeamPersonSeeds,
  extractTeamPersonSeedsFromText,
  inferCeoRole
};
