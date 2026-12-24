const { embedWithIdentity, embeddingIdentityKey } = require("../../shared-ai/embedding-identity.js");
"use strict";

const { validateRagRows } = require("../rag-stage-checkpoint.js");
const { COMPANY_INTRO_MODULES } = require("../../company/model/company-intro-schema.js");
const { uniqueRows } = require("./retrieval-service.js");

function createSectionEvidenceService({
  templates = {},
  ragConfig = {},
  vectorStore = null,
  rerankerService = null,
  embedTexts,
  embedTextsWithIdentity
} = {}) {
  async function buildSectionEvidenceContext(material, options = {}) {
    options.signal?.throwIfAborted?.();
    if (!vectorStore?.search || !vectorStore?.isEnabled?.()) return { text: "", groups: [] };
    const sectionNames = inferSectionNames(material, templates);
    if (!sectionNames.length) return { text: "", groups: [] };
    const groups = [];
    for (const section of sectionNames) {
      options.signal?.throwIfAborted?.();
      const queries = buildSectionQueries(material, section);
      const run = async ragStageState => {
        const stageOptions = { ...options, ragStageState };
        const generated = await embedWithIdentity({ embedTexts, embedTextsWithIdentity }, queries, stageOptions);
        const queryEmbeddings = generated.vectors;
        const rows = [];
        for (const embedding of queryEmbeddings) {
          stageOptions.signal?.throwIfAborted?.();
          const hits = await vectorStore.search({
            signal: stageOptions.signal,
            companyName: material.companyName || "",
            sourceIds: material.sourceIds || [],
            queryEmbedding: embedding,
            embeddingModel: embeddingIdentityKey(generated.identity),
            limit: ragConfig.sectionDatabaseMaxChunks || 4
          });
          stageOptions.signal?.throwIfAborted?.();
          rows.push(...hits);
        }
        const chunks = uniqueRows(rows)
          .sort((a, b) => Number(b.score || 0) - Number(a.score || 0))
          .slice(0, Math.max(ragConfig.sectionDatabaseMaxChunks || 4, 1) * 2);
        const selected = rerankerService?.rerank
          ? await rerankerService.rerank({
            query: queries.join("\n"),
            items: chunks,
            textOf: (item) => item.content || "",
            limit: ragConfig.sectionDatabaseMaxChunks || 4,
            context: stageOptions,
            signal: stageOptions.signal
          })
          : chunks.slice(0, ragConfig.sectionDatabaseMaxChunks || 4);
        stageOptions.signal?.throwIfAborted?.();
        return selected;
      };
      const selected = options.runRagStage
        ? await options.runRagStage({ key: `section:${section}`, database: true,
          input: { queries, companyName: material.companyName || "", sourceIds: material.sourceIds || [], limit: ragConfig.sectionDatabaseMaxChunks || 4 },
          validate: validateRagRows, run })
        : await run({});
      if (selected.length) groups.push({ section, chunks: selected });
    }
    const maxChars = ragConfig.sectionEvidenceMaxLength || 10000;
    const text = formatSectionEvidenceContext(groups).slice(0, maxChars);
    return { text, groups };
  }

  return { buildSectionEvidenceContext };
}

function buildSectionQueries(material, section) {
  const subject = String(material.companyName || material.title || "").replace(/\.[^.]+$/, "").trim();
  const prefix = subject ? `${subject} ` : "";
  const includeWords = material.sectionHints?.[section]?.include || companyIntroModuleHints(section);
  return Array.from(new Set([
    `${prefix}${section}`,
    `${prefix}${section} ${includeWords.slice(0, 8).join(" ")}`
  ].map((item) => item.trim()).filter(Boolean)));
}

function inferSectionNames(material, templates = {}) {
  const explicitType = String(material.type || material.entryType || "").trim();
  const type = explicitType && templates[explicitType]
    ? explicitType
    : (material.companyName && templates["公司"] ? "公司" : Object.keys(templates)[0]);
  const sectionNames = Array.isArray(templates[type]) ? templates[type] : [];
  if (type !== "公司" && !material.companyName) return sectionNames;
  return Array.from(new Set([
    ...COMPANY_INTRO_MODULES.map((module) => `公司介绍/${module.title}`),
    ...sectionNames
  ]));
}

function companyIntroModuleHints(section) {
  const title = String(section || "").replace(/^公司介绍\//, "");
  const hints = {
    一句话简介: ["主营业务", "专注", "定位", "是一家", "核心产品"],
    公司基本信息: ["公司名称", "成立时间", "成立于", "总部", "所属行业", "官网"],
    创始团队: ["创始人", "CEO", "联合创始人", "核心团队", "教育背景", "曾任"],
    公司定位: ["定位", "目标客户", "场景", "解决", "愿景"],
    产品与服务: ["产品", "服务", "平台", "解决方案", "使用场景"],
    技术与能力: ["技术", "研发", "专利", "认证", "壁垒", "能力"],
    商业模式: ["收入", "定价", "销售模式", "经销", "直销", "交付"],
    市场与行业: ["赛道", "市场规模", "行业趋势", "竞品", "竞争对手"],
    客户与案例: ["客户", "案例", "代表客户", "合作", "交付"],
    经营进展: ["营收", "收入", "利润", "增长", "里程碑", "用户数"],
    融资与股东: ["融资", "轮次", "投资方", "股东", "估值", "pre-IPO"]
  };
  return hints[title] || [];
}

function formatSectionEvidenceContext(groups) {
  if (!groups.length) return "";
  const body = groups.map((group) => {
    const chunks = group.chunks.map((chunk, index) => [
      `【${group.section}-E${index + 1}｜source=${chunk.source_id || chunk.sourceId || ""}｜score=${Number(chunk.score || 0).toFixed(4)}】`,
      chunk.content || ""
    ].join("\n")).join("\n\n");
    return `### ${group.section}\n${chunks}`;
  }).join("\n\n");
  return [
    "以下是按 Wiki 栏目分别从本地向量库召回的证据。整理 sections 时必须优先使用对应栏目下的证据；没有证据的栏目写无证据，不要用其他栏目硬凑。",
    body
  ].join("\n\n");
}

module.exports = {
  buildSectionQueries,
  companyIntroModuleHints,
  createSectionEvidenceService,
  formatSectionEvidenceContext,
  inferSectionNames
};
