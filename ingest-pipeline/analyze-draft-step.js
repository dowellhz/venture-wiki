const { getRuntimeEnvValue } = require("../shared/runtime-config.js");
const { computeDraftQuality } = require("../quality/draft-quality-service.js");
const { buildCanonicalCompanyIntro } = require("../company/model/company-intro-builder.js");
const { timeOperation, timingMetaFromMaterial } = require("../shared/timing-service.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");

function createAnalyzeDraftStep({
  modelAnalysisService,
  templates,
  investmentFieldTaxonomy,
  normalizer,
  id,
  now,
  normalizeType,
  inferType,
  inferTitle,
  selectSectionsForAnalysis,
  syncCompanyIntroSection,
  getCompanyTaxonomyFromState,
  entityExtractionService,
  buildSourceRecord,
  buildDraftRecord,
  companyEvidenceService = null,
  companyQualityPolicy = null,
  appendAuditEvent = async () => {}
}) {
  const { summarize, cleanText, ensureDetailedCompanyIntro, normalizeWikiText } = normalizer;
  const timeAnalyzeStep = createTimedAnalyzeStep(appendAuditEvent);
  const audit = createAuditRecorder(appendAuditEvent);

  async function analyzeAndBuildDraft({ state, repo, material, options, sourceId, draftId = "", context = {} }) {
    material.companyTaxonomy = getCompanyTaxonomyFromState(state, investmentFieldTaxonomy);
    context.reportProgress?.({
      stage: "ai-analysis",
      stageIndex: 2,
      message: `正在整理 Wiki 草稿「${material.title || "未命名资料"}」。`,
      detail: "准备模型输入和 RAG 证据"
    });
    const analysis = await timeAnalyzeStep(
      "modelAnalysis",
      "模型分析",
      context,
      material,
      () => modelAnalysisService.analyzeMaterial(material, context)
    );
    await traceSectionState("analysis-result", {
      material,
      options,
      context,
      analysis,
      sections: analysis.sections,
      companyIntroData: analysis.companyIntroData
    });
    context.reportProgress?.({
      stage: "draft-build",
      stageIndex: 3,
      message: `模型分析完成，正在生成可发布草稿「${material.title || "未命名资料"}」。`,
      detail: `分析引擎：${analysis.engine || "local"}`
    });
    const specifiedCompany = String(material.companyName || options.companyName || "").trim();
    const type = specifiedCompany ? "公司" : (normalizeType(analysis.type, templates) || inferType(`${material.title}\n${material.text}`));
    const title = specifiedCompany || analysis.title || inferTitle(material.text, material.title, type, repo.draftCount());
    const createdAt = material.syncedAt || now();
    const summary = normalizeWikiText(analysis.summary || summarize(material.text), { singleLine: true });
    const cleanedText = buildArchiveCleanedText({
      analysisCleanedText: analysis.cleanedText,
      materialText: material.text,
      normalizeWikiText,
      cleanText
    });
    const selectedSections = await timeAnalyzeStep(
      "selectSections",
      "选择草稿栏目",
      context,
      material,
      () => selectSectionsForAnalysis(type, analysis, material.text, {
        templates,
        normalizer,
        investmentFieldTaxonomy
      })
    );
    await traceSectionState("selected-sections", {
      material,
      options,
      context,
      analysis,
      title,
      type,
      sections: selectedSections,
      companyIntroData: analysis.companyIntroData
    });
    const sections = syncCompanyIntroSection(type, selectedSections, analysis.companyIntro, normalizer);
    await traceSectionState("after-company-intro-sync", {
      material,
      options,
      context,
      analysis,
      title,
      type,
      sections,
      companyIntroData: analysis.companyIntroData
    });
    const canonicalIntro = type === "公司"
      ? await timeAnalyzeStep(
          "buildCanonicalCompanyIntro",
          "生成标准公司简介",
          context,
          material,
          () => buildCanonicalCompanyIntro({
            title,
            summary,
            companyIntro: analysis.companyIntro,
            companyIntroData: analysis.companyIntroData,
            sections,
            normalizeCompanyIntroText: normalizer.normalizeCompanyIntroText,
            normalizeWikiText
          })
        )
      : { companyIntroData: {}, companyIntro: "" };
    const companyIntro = normalizeWikiText(
      canonicalIntro.companyIntro || ensureDetailedCompanyIntro(analysis.companyIntro, material.text, title, type, summary),
      { keepParagraphs: true }
    );
    const companyIntroData = canonicalIntro.companyIntroData;
    const finalSections = syncCompanyIntroSection(type, sections, companyIntro, normalizer);
    await traceSectionState("final-draft-sections", {
      material,
      options,
      context,
      analysis,
      title,
      type,
      sections: finalSections,
      companyIntroData
    });
    material.extractedEntities = entityExtractionService?.extractEntities
      ? await timeAnalyzeStep(
          "extractEntities",
          "实体抽取",
          context,
          material,
          () => entityExtractionService.extractEntities(material.text, { signal: context.signal })
        )
      : [];
    const source = buildSourceRecord({ sourceId, material, options, analysis, summary, cleanedText, createdAt });
    const fieldEvidence = companyEvidenceService?.buildFieldEvidence
      ? await timeAnalyzeStep(
          "buildFieldEvidence",
          "构建字段证据",
          context,
          material,
          () => companyEvidenceService.buildFieldEvidence({
            title,
            type,
            summary,
            companyIntro,
            companyIntroData,
            sections: finalSections
          }, [source])
        )
      : [];
    const draft = buildDraftRecord({
      draftId: draftId || id("draft"),
      title,
      type,
      summary,
      companyIntro,
      companyIntroData,
      sections: finalSections,
      material,
      options,
      specifiedCompany,
      sourceId,
      analysis,
      fieldEvidence,
      createdAt
    });
    await traceSectionState("draft-record", {
      material,
      options,
      context,
      analysis,
      title,
      type,
      draftId: draft.id,
      sections: draft.sections,
      companyIntroData: draft.companyIntroData
    });
    draft.quality = await timeAnalyzeStep(
      "computeDraftQuality",
      "草稿质量评分",
      context,
      material,
      () => computeDraftQuality({
        draft,
        sources: [source],
        material,
        minParsedTextLength: 80,
        companyQualityPolicy
      })
    );
    return { analysis, source, draft, title, type, cleanedText, createdAt };
  }

  async function traceSectionState(stage, {
    material = {},
    options = {},
    context = {},
    analysis = {},
    title = "",
    type = "",
    draftId = "",
    sections = {},
    companyIntroData = {}
  } = {}) {
    if (getRuntimeEnvValue("WIKI_INGEST_SECTION_TRACE") !== "1") return;
    if (type && type !== "公司") return;
    const targetTitle = title || material.companyName || options.companyName || analysis.title || material.title || "";
    const sectionSnapshot = summarizeSections(sections, normalizer);
    const basicInfo = companyIntroData?.basicInfo || {};
    const trace = {
      stage,
      jobId: context.jobId || context.job?.id || "",
      sourceTitle: material.title || "",
      sourcePath: material.path || material.originalPath || "",
      draftId,
      title: targetTitle,
      type: type || analysis.type || "",
      engine: analysis.engine || "",
      companyIntroData: {
        hasData: Boolean(companyIntroData && Object.keys(companyIntroData || {}).length),
        basicInfo: {
          companyName: basicInfo.公司名称 || basicInfo.companyName || "",
          industry: basicInfo.所属行业 || basicInfo.industry || "",
          ceo: basicInfo.CEO || basicInfo.ceo || "",
          founded: basicInfo.成立时间 || basicInfo.foundedYear || ""
        },
        financing: summarizeFinancing(companyIntroData?.financing)
      },
      sections: sectionSnapshot,
      fields: Object.fromEntries(Object.entries(sectionSnapshot).map(([key, value]) => [key, {
        present: Boolean(value.text),
        missing: value.missing,
        preview: value.preview
      }]))
    };
    await audit.record("ingest.section_trace", trace).catch(() => {});
  }

  return { analyzeAndBuildDraft };
}

function createTimedAnalyzeStep(appendAuditEvent) {
  return (operation, label, context, material, run) => timeOperation({
    appendAuditEvent,
    eventType: "ingest.company_generation.timing",
    operation: `analyzeDraft.${operation}`,
    label,
    context,
    meta: timingMetaFromMaterial(material),
    run
  });
}

function summarizeSections(sections = {}, normalizer = {}) {
  const keys = ["投资领域", "本轮融资", "融资历史", "财务与经营数据", "核心业务", "商业模式", "行业地位", "近期动态", "风险与问题"];
  const result = {};
  for (const key of keys) {
    const text = String(sections?.[key] || "").trim();
    result[key] = {
      text: Boolean(text),
      missing: Boolean(text && normalizer.isMissingInfo?.(text)),
      preview: text.slice(0, 120)
    };
  }
  return result;
}

function summarizeFinancing(financing = {}) {
  const rounds = Array.isArray(financing?.rounds) ? financing.rounds : [];
  return {
    hasContent: Boolean(String(financing?.content || "").trim()),
    contentPreview: String(financing?.content || "").trim().slice(0, 120),
    roundCount: rounds.length,
    roundsPreview: rounds.slice(0, 3).map((round) => ({
      date: round?.date || "",
      round: round?.round || "",
      amount: round?.amount || "",
      investors: round?.investors || "",
      valuation: round?.valuation || ""
    }))
  };
}

function buildArchiveCleanedText({ analysisCleanedText, materialText, normalizeWikiText, cleanText }) {
  const preserve = (text) => normalizeWikiText(text || "", { keepParagraphs: true }).trim();
  const analyzed = preserve(analysisCleanedText);
  const materialMarkdown = preserve(materialText);
  if (!analyzed) return materialMarkdown || cleanText(materialText || "");
  if (shouldPreferMaterialMarkdown(analyzed, materialMarkdown)) return materialMarkdown;
  return analyzed;
}

function shouldPreferMaterialMarkdown(analyzed, materialMarkdown) {
  if (!materialMarkdown) return false;
  const materialHasMarkdownTable = hasMarkdownTable(materialMarkdown);
  if (!materialHasMarkdownTable) return false;
  const analyzedHasCompressedTable = /[|｜]/.test(analyzed) && analyzed.split("\n").length < 3;
  if (analyzedHasCompressedTable) return true;
  return materialMarkdown.length > analyzed.length * 1.2;
}

function hasMarkdownTable(text) {
  return /\n\s*\|.+\|\s*\n\s*\|[\s:|-]+\|\s*(?:\n|$)/.test(`\n${String(text || "")}`);
}

module.exports = { createAnalyzeDraftStep };
