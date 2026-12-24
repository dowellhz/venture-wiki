(function initWikiEntryActionPersonPromotion(global) {
  function create({
    personFactModel = null,
    entryStates = {},
    now = () => new Date().toISOString(),
    id = (prefix) => `${prefix}_${Date.now().toString(36)}`
  } = {}) {
    const ENTRY_STATES = entryStates || {};

    function buildFormalPersonEntry(seed = {}) {
      const createdAt = now();
      const profile = {
        ...(seed.personProfile || {}),
        dataStatus: "enriched",
        profileText: seed.personProfile?.profileText || seed.sections?.人物简介 || seed.summary || ""
      };
      const evidence = personFactModel?.mergeEvidence?.([], seed.evidence || []) || (Array.isArray(seed.evidence) ? seed.evidence : []);
      const personFacts = personFactModel?.mergeFacts?.([], seed.personFacts || []) || (Array.isArray(seed.personFacts) ? seed.personFacts : []);
      const factBackedSeed = { ...seed, evidence, personFacts };
      const sections = personFactModel?.buildSectionsFromFacts
        ? buildFormalPersonSections({ ...factBackedSeed, sections: personFactModel.buildSectionsFromFacts(factBackedSeed) }, profile)
        : buildFormalPersonSections(seed, profile);
      const summary = personFactModel?.buildProfileSummary?.({ ...factBackedSeed, personProfile: profile }) || seed.summary || "";
      const tags = Array.from(new Set([
        ...(Array.isArray(seed.tags) ? seed.tags : []),
        "正式人物",
        "待完善"
      ].filter((item) => item && item !== "seeded")));
      return {
        ...seed,
        id: seed.id || id("person"),
        type: "人物",
        status: ENTRY_STATES.DRAFT || "草稿",
        owner: "当前用户",
        createdAt: seed.createdAt || createdAt,
        ingestedAt: seed.ingestedAt || createdAt,
        updatedAt: createdAt,
        watch: Boolean(seed.watch),
        tags,
        personProfile: profile,
        personFacts,
        evidence,
        summary: String(summary || seed.summary || "").trim(),
        companyIntro: "",
        sections,
        sourceIds: Array.isArray(seed.sourceIds) ? seed.sourceIds : [],
        timeline: Array.isArray(seed.timeline) && seed.timeline.length
          ? seed.timeline
          : [{ date: new Date(createdAt).getFullYear().toString(), text: "由公司 CEO 信息生成正式人物条目" }],
        versions: [{ at: createdAt, by: "当前用户", reason: "从 CEO 种子人物转为正式条目" }]
      };
    }

    function buildFormalPersonSections(seed = {}, profile = {}) {
      const sections = seed.sections && typeof seed.sections === "object" ? { ...seed.sections } : {};
      const companies = Array.isArray(profile.currentCompanies) ? profile.currentCompanies.join("、") : "";
      const currentTitle = profile.currentTitle || "CEO";
      const summary = String(seed.summary || "").trim();
      const profileText = String(profile.profileText || sections.人物简介 || summary || "").trim();
      return {
        人物简介: profileText,
        当前身份: sections.当前身份 || `${seed.title || "该人物"}现任${companies || "关联公司"} ${currentTitle}。`,
        工作经历: sections.工作经历 || "",
        教育经历: sections.教育经历 || "",
        关联公司: sections.关联公司 || companies,
        相关新闻: sections.相关新闻 || "",
        发表观点: sections.发表观点 || "",
        外部链接: sections.外部链接 || "",
        风险与争议: sections.风险与争议 || "",
        ...sections
      };
    }

    return {
      buildFormalPersonEntry,
      buildFormalPersonSections
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiEntryActionPersonPromotion = api;
})(typeof window !== "undefined" ? window : globalThis);
