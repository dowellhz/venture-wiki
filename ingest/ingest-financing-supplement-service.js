const { rankSupplementalPages } = require("../quality/public.js");
const { buildFinancingRoundSupplementQueries } = require("../shared-company/financing-round-supplement.js");
const {
  appendMaterialPaths,
  dedupePublicPages,
  mergeMaterialResearchPlan
} = require("./ingest-utils.js");

function createIngestFinancingSupplementService({
  crawlerService,
  resolveCrawlerServiceForMaterial = null,
  audit,
  isMissingInfo
}) {
  async function maybeSupplementNewCompanyFinancing({ material, draft, title, context = {} }) {
    if (draft?.type !== "公司") return { changed: false };
    const companyName = chooseFinancingSupplementSearchName({ draft, title, material });
    if (!companyName) return { changed: false };
    const activeCrawlerService = resolveCrawlerServiceForMaterial
      ? (resolveCrawlerServiceForMaterial({
          ...material,
          companyName,
          type: "公司"
        }, { ...context, companyName, entryType: "公司" }) || crawlerService)
      : crawlerService;
    if (!activeCrawlerService?.fetchCompanyInfoByQueries) return { changed: false };
    const text = [
      draft.summary,
      draft.companyIntro,
      draft.sections?.本轮融资,
      draft.sections?.融资历史,
      material.text
    ].filter(Boolean).join("\n\n");
    const includeGeneralQueries = [
      draft.sections?.本轮融资,
      draft.sections?.融资历史
    ].some((value) => !String(value || "").trim() || isMissingInfo(value));
    if (!includeGeneralQueries && hasCompletedFinancingResearch(material)) {
      await audit.record("ingest.financing_round_supplement.skipped_research_covered", {
        actor: "融资历史补搜",
        title: companyName,
        originalTitle: title || draft.title || material.companyName || "",
        reason: "company_deep_research 已抓取融资目标网页，且本轮融资与融资历史均已有内容"
      });
      return { changed: false, reason: "financing_research_already_completed" };
    }
    const queries = buildFinancingRoundSupplementQueries(companyName, text, {
      includeGeneralQueries,
      excludeKnownRounds: true,
      searchCompanyName: companyName,
      maxGeneralQueries: 3
    });
    if (!queries.length) return { changed: false };
    context.reportProgress?.({
      stage: "public-enrichment",
      stageIndex: 2,
      message: `正在补搜「${companyName}」融资资料。`,
      detail: queries.map((item) => item.query).join("；")
    });
    await audit.record("ingest.financing_round_supplement.plan", {
      actor: "融资历史补搜",
      title: companyName,
      originalTitle: title || draft.title || material.companyName || "",
      includeGeneralQueries,
      queries: queries.map((item) => item.query)
    });
    const publicInfo = await activeCrawlerService.fetchCompanyInfoByQueries(companyName, queries, {
      ...context,
      currentRunUrls: Array.from(new Set([
        ...(Array.isArray(context.currentRunUrls) ? context.currentRunUrls : []),
        ...(material.publicPages || []).map((page) => page?.url).filter(Boolean)
      ]))
    });
    const pages = rankSupplementalPages(
      (publicInfo.pages || []).filter((page) => String(page.rawText || page.rawMarkdown || page.searchSummary || "").trim()),
      { companyName, plan: [{ section: "融资历史", queries }] }
    ).map((item) => ({ ...item.page, accuracyScore: item.score }));
    const sourceText = String(publicInfo.text || publicInfo.sourceText || "").trim();
    if (!sourceText && !pages.length) {
      await audit.record("ingest.financing_round_supplement.no_result", {
        actor: "融资历史补搜",
        title: companyName,
        originalTitle: title || draft.title || material.companyName || "",
        includeGeneralQueries,
        queries: queries.map((item) => item.query)
      });
      context.reportProgress?.({
        stage: "public-enrichment",
        stageIndex: 2,
        status: "warn",
        message: `早期融资补搜未找到可用网页，继续使用已抓取资料生成「${companyName}」。`,
        detail: queries.map((item) => item.query).join("；")
      });
      return { changed: false };
    }
    const supplementText = [
      "以下是检测到后期融资轮次后自动补搜的早期融资资料。只用于补齐融资历史；没有明确证据不要编造。",
      `补搜轮次：${queries.map((item) => item.key.replace(/补搜$/, "")).join("、")}`,
      sourceText || pages.map((page) => page.rawText || page.rawMarkdown || page.searchSummary || "").join("\n\n")
    ].filter(Boolean).join("\n\n");
    material.text = [material.text, supplementText].filter(Boolean).join("\n\n");
    material.publicPages = dedupePublicPages([...(material.publicPages || []), ...pages]);
    material.path = appendMaterialPaths(material.path, pages.map((page) => page.url).filter(Boolean));
    material.researchPlan = mergeMaterialResearchPlan(material.researchPlan, queries);
    material.sourcePriority = material.sourcePriority || "public-supplement";
    await audit.record("ingest.financing_round_supplement.success", {
      actor: "融资历史补搜",
      title: companyName,
      originalTitle: title || draft.title || material.companyName || "",
      includeGeneralQueries,
      queries: queries.map((item) => item.query),
      pages: pages.length
    });
    context.reportProgress?.({
      stage: "public-enrichment",
      stageIndex: 2,
      status: "success",
      message: `早期融资补搜完成，已并入「${companyName}」生成资料。`,
      detail: `补搜网页：${pages.length}；轮次：${queries.map((item) => item.key.replace(/补搜$/, "")).join("、")}`
    });
    return { changed: true, pages, queries, supplementText };
  }

  return { maybeSupplementNewCompanyFinancing };
}

function chooseFinancingSupplementSearchName({ draft = {}, title = "", material = {} } = {}) {
  const basicInfo = draft.companyIntroData?.basicInfo || {};
  const candidates = [
    basicInfo.公司名称,
    basicInfo.companyName,
    material.companyName,
    draft.title,
    title
  ].map((value) => String(value || "").trim()).filter(Boolean);
  return candidates
    .sort((a, b) => scoreCompanySearchName(b) - scoreCompanySearchName(a))[0] || "";
}

function scoreCompanySearchName(value) {
  const text = String(value || "").trim();
  if (!text) return 0;
  let score = Math.min(text.length, 80);
  if (/有限公司|股份有限公司|集团|医药|科技|Biotech|Pharma|Therapeutics|Inc\.?|Ltd\.?/i.test(text)) score += 30;
  if (/^[\u4e00-\u9fa5]{1,3}$/.test(text)) score -= 20;
  return score;
}

function hasCompletedFinancingResearch(material = {}) {
  if (material.researchPlan?.engine !== "company_deep_research") return false;
  const coverage = Array.isArray(material.researchPlan.coverage)
    ? material.researchPlan.coverage
    : [];
  const coveredFields = new Set(coverage
    .filter((item) => item?.status === "sufficient")
    .map((item) => String(item?.field || item?.section || "").trim()));
  if (coveredFields.has("本轮融资") && coveredFields.has("融资历史")) return true;
  const targetsFinancing = (item) => normalizeIntendedFields(item)
    .some((field) => field === "本轮融资" || field === "融资历史");
  const planned = (material.researchPlan.queries || []).some(targetsFinancing);
  const hydrated = (material.publicPages || []).some((page) => (
    targetsFinancing(page)
    && String(page.rawText || page.rawMarkdown || page.text || page.markdown || "").trim().length >= 120
  ));
  return planned && hydrated;
}

function normalizeIntendedFields(item = {}) {
  const values = item.intendedFields || item.fields || item.field || item.section || [];
  return (Array.isArray(values) ? values : [values])
    .map((value) => String(value || "").trim())
    .filter(Boolean);
}

module.exports = {
  createIngestFinancingSupplementService,
  chooseFinancingSupplementSearchName,
  hasCompletedFinancingResearch,
  scoreCompanySearchName
};
