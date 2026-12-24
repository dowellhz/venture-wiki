"use strict";

const { normalizeCompanyLookupName } = require("../../shared-company/company-alias-utils.js");
const { ENTRY_STATES } = require("../../shared/entry-lifecycle-contract.js");
const { isRicherProfileText, normalizePersonName } = require("./person-ceo-name-utils.js");
const { buildCeoProfileText, inferCeoRole } = require("./person-ceo-seeds.js");
const {
  formatCategoryText,
  inferCompanyCategories,
  normalizeCategoryPairs
} = require("./person-company-category-utils.js");
const { sanitizeExistingPersonFacts } = require("./person-ceo-fact-sanitizer.js");

function createPersonCeoEntryBuilder({ personFactModel, now, id } = {}) {
  function buildPersonFromCompanyCeo(company, name, companyNames = [], taxonomy = [], seed = {}) {
    const createdAt = now();
    const personId = id("person", [normalizePersonName(name), normalizeCompanyLookupName(companyNames[0] || company.title || company.id)]);
    const evidence = buildCeoEvidence(personId, company, name, seed);
    const personFacts = buildCeoFacts(personId, company, name, evidence, seed);
    const currentTitle = seed.role || inferCeoRole(company, name) || "CEO";
    const summary = `${name}现任${company.title || companyNames[0] || "关联公司"} ${currentTitle}。`;
    const profileText = buildCeoProfileText(company, name) || summary;
    const industryCategories = normalizeCategoryPairs(inferCompanyCategories(company, taxonomy));
    const entry = {
      id: personId,
      title: name,
      type: "人物",
      status: ENTRY_STATES.PUBLISHED,
      owner: seed.source === "team" ? "核心团队自动入库" : "CEO 自动入库",
      createdAt,
      ingestedAt: createdAt,
      updatedAt: createdAt,
      watch: false,
      summary,
      companyIntro: "",
      tags: Array.from(new Set(["人物", currentTitle, seed.source === "team" ? "核心团队" : "CEO", "公司入库自动生成"])),
      personProfile: {
        dataStatus: "enriched",
        profileText,
        currentTitle,
        currentCompanies: [company.title || companyNames[0] || ""].filter(Boolean),
        industryCategories,
        companyRelations: [buildCompanyRelation(company, currentTitle, companyNames)],
        sourceCoverage: { profile: "internal", workExperience: "internal" }
      },
      evidence,
      personFacts,
      sections: {},
      sourceIds: Array.isArray(company.sourceIds) ? company.sourceIds : [],
      timeline: [{ date: new Date(createdAt).getFullYear().toString(), text: seed.source === "team" ? "由公司核心团队信息自动创建人物条目" : "由公司 CEO 信息自动创建人物条目" }],
      versions: [{ at: createdAt, by: seed.source === "team" ? "核心团队自动入库" : "CEO 自动入库", reason: seed.source === "team" ? "由公司入库同步核心团队人物" : "由公司入库同步 CEO 人物" }]
    };
    entry.sections = personFactModel.buildSectionsFromFacts(entry);
    entry.personProfile = { ...entry.personProfile, ...personFactModel.updateProfileFromFacts(entry) };
    entry.sections = {
      ...entry.sections,
      人物简介: profileText,
      当前身份: entry.summary,
      工作经历: entry.sections.工作经历 || `${company.title || companyNames[0] || "关联公司"} · ${currentTitle} · 当前任职`,
      教育经历: entry.sections.教育经历 || "",
      关联公司: companyNames.join("、"),
      行业分类: formatCategoryText(industryCategories),
      相关新闻: entry.sections.相关新闻 || "",
      发表观点: entry.sections.发表观点 || "",
      外部链接: entry.sections.外部链接 || "",
      风险与争议: entry.sections.风险与争议 || ""
    };
    return entry;
  }

  function enrichExistingPerson(person, company, name, companyNames = [], taxonomy = [], seed = {}) {
    const currentTitle = seed.role || inferCeoRole(company, name) || "CEO";
    const relation = buildCompanyRelation(company, currentTitle, companyNames);
    const evidence = personFactModel.mergeEvidence(person.evidence || [], buildCeoEvidence(person.id, company, name, seed));
    const personFacts = personFactModel.mergeFacts(sanitizeExistingPersonFacts(person.personFacts || []), buildCeoFacts(person.id, company, name, evidence, seed));
    const currentCompanies = Array.from(new Set([...(person.personProfile?.currentCompanies || []), company.title || companyNames[0] || ""].filter(Boolean)));
    const companyRelations = mergeCompanyRelations(person.personProfile?.companyRelations || [], [relation]);
    const profileText = buildCeoProfileText(company, name);
    const industryCategories = normalizeCategoryPairs(inferCompanyCategories(company, taxonomy));
    const entry = {
      ...person,
      updatedAt: now(),
      tags: Array.from(new Set([...(person.tags || []), currentTitle, seed.source === "team" ? "核心团队" : "CEO", "公司入库自动更新"])),
      personProfile: {
        ...(person.personProfile || {}),
        dataStatus: person.personProfile?.dataStatus === "seeded" ? "enriched" : (person.personProfile?.dataStatus || "enriched"),
        currentTitle: person.personProfile?.currentTitle || currentTitle,
        currentCompanies,
        industryCategories,
        companyRelations,
        sourceCoverage: {
          ...(person.personProfile?.sourceCoverage || {}),
          profile: person.personProfile?.sourceCoverage?.profile || "internal",
          workExperience: person.personProfile?.sourceCoverage?.workExperience || "internal"
        }
      },
      evidence,
      personFacts
    };
    entry.sections = {
      ...(person.sections || {}),
      ...personFactModel.buildSectionsFromFacts(entry),
      关联公司: Array.from(new Set([...currentCompanies, ...companyNames])).filter(Boolean).join("、"),
      行业分类: formatCategoryText(industryCategories)
    };
    entry.personProfile = { ...entry.personProfile, ...personFactModel.updateProfileFromFacts(entry) };
    entry.summary = personFactModel.buildProfileSummary(entry) || entry.summary || `${name}现任${company.title || companyNames[0] || "关联公司"} ${currentTitle}。`;
    const currentProfileText = entry.personProfile?.profileText || entry.sections?.人物简介 || entry.summary;
    if (isRicherProfileText(profileText, currentProfileText)) {
      entry.sections.人物简介 = profileText;
      entry.personProfile.profileText = profileText;
    } else {
      entry.personProfile.profileText = currentProfileText || entry.summary || "";
    }
    entry.companyIntro = "";
    entry.versions = [{ at: now(), by: seed.source === "team" ? "核心团队自动入库" : "CEO 自动入库", reason: seed.source === "team" ? "由公司入库补充核心团队关联公司" : "由公司入库补充 CEO 关联公司" }, ...(entry.versions || [])];
    return entry;
  }

  function buildCeoEvidence(personId, company, name, seed = {}) {
    const companyName = company.title || company.companyIntroData?.basicInfo?.公司名称 || "关联公司";
    return [personFactModel.buildInternalEvidence({
      personId,
      sourceEntry: company,
      claimPath: seed.sourcePath || "companyIntroData.basicInfo.CEO",
      excerpt: seed.excerpt || `${companyName} ${seed.role || "CEO"}：${name}`
    })];
  }

  function buildCeoFacts(personId, company, name, evidence = [], seed = {}) {
    const evidenceIds = evidence.map((item) => item.id).filter(Boolean);
    const role = seed.role || inferCeoRole(company, name) || "CEO";
    const organization = company.title || company.companyIntroData?.basicInfo?.公司名称 || "关联公司";
    return [
      personFactModel.buildFact({ personId, factType: "current_role", status: "accepted", confidence: 0.82, value: { organization, companyEntryId: company.id || "", role, isCurrent: true, summary: `${name}现任${organization} ${role}。` }, evidenceIds }),
      personFactModel.buildFact({ personId, factType: "work_experience", status: "accepted", confidence: 0.78, value: { organization, companyEntryId: company.id || "", role, period: "当前任职", isCurrent: true }, evidenceIds }),
      personFactModel.buildFact({ personId, factType: "profile", status: "accepted", confidence: 0.72, value: { summary: `${name}现任${organization} ${role}。` }, evidenceIds })
    ];
  }

  return Object.freeze({ buildPersonFromCompanyCeo, enrichExistingPerson });
}

function buildCompanyRelation(company, role, companyNames = []) {
  return { companyEntryId: company.id || "", companyId: company.id || "", companyName: company.title || companyNames[0] || "", companyNames, companyNameOptions: companyNames, role, relationType: "current_role" };
}

function mergeCompanyRelations(existing = [], incoming = []) {
  return Array.from(new Map([...existing, ...incoming].map((item) => [
    `${item.companyEntryId || ""}:${item.companyName || ""}:${item.role || ""}:${item.relationType || ""}`,
    item
  ])).values());
}

module.exports = { createPersonCeoEntryBuilder };
