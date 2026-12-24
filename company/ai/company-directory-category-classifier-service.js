"use strict";

const { createAuditRecorder } = require("../../shared/service-decorators.js");
const { recordTokenUsage } = require("../../shared/token-usage-service.js");
const { createModelResultCheckpoint, executeModelRequest } = require("../../ai/public.js");
const { investmentFieldTaxonomy } = require("../../shared/shared-config.js");
const {
  companyCategoryRequiresAiConfirmation,
  getCompanyDirectoryCategoryCandidates,
  getCompanyDirectoryClassificationSignature,
  getCompanyDirectoryTaxonomySignature,
  normalizeCompanyTaxonomy
} = require("../../shared/company-investment-category-matcher.js");

function createCompanyDirectoryCategoryClassifierService({
  getModelConfig,
  appendAuditEvent,
  signalWithTimeout,
  isAbortError,
  modelRequestUrl,
  parseJsonObject,
  fetchImpl = (...args) => fetch(...args),
  readRuntimeEnv = () => "",
  recordUsage = recordTokenUsage,
  now = () => new Date().toISOString()
}) {
  const audit = createAuditRecorder(appendAuditEvent);

  async function classifyCompanyDirectory(company = {}, taxonomy = [], context = {}) {
    const normalizedTaxonomy = normalizeCompanyTaxonomy(taxonomy).length
      ? normalizeCompanyTaxonomy(taxonomy)
      : normalizeCompanyTaxonomy(investmentFieldTaxonomy);
    const candidates = context.candidateMode === "heuristic"
      ? getCompanyDirectoryCategoryCandidates({
        ...company,
        directoryCategoryClassification: null
      }, normalizedTaxonomy)
      : expandTaxonomyCandidates(normalizedTaxonomy);
    if (
      candidates.length <= 1
      && !candidates.some((candidate) => companyCategoryRequiresAiConfirmation(candidate))
    ) return null;
    const config = getModelConfig();
    const apiKey = config.apiKey || readRuntimeEnv("DEEPSEEK_API_KEY") || "";
    const messages = buildCompanyDirectoryCategoryMessages(company, candidates);
    try {
      context.signal?.throwIfAborted?.();
      const sourceSignature = getCompanyDirectoryClassificationSignature(company);
      const taxonomySignature = getCompanyDirectoryTaxonomySignature(normalizedTaxonomy);
      const checkpoint = createModelResultCheckpoint({ context, config, messages,
        inputRevisionData: { sourceSignature, taxonomySignature }, namespace: "companyDirectoryClassification",
        stage: "classified", artifactKey: "classification", designVersion: "directory-classification-normalization-v2",
        validate: value => {
          if (value?.method !== "ai" || value.sourceSignature !== sourceSignature || value.taxonomySignature !== taxonomySignature
            || !value.categories?.length || normalizeCompanyDirectoryCategoryResult(value, candidates, normalizedTaxonomy)
              .categories.length !== value.categories.length) throw new Error("目录分类 checkpoint 结果无效");
        } });
      const restored = checkpoint?.restore();
      if (restored) return restored;
      if (!apiKey && config.requiresApiKey !== false) return null;
      const auditMeta = { companyId: company.id || "", companyName: company.title || "" };
      const result = await executeModelRequest({
        config,
        apiKey,
        label: "公司目录主营分类",
        operation: "company_directory_category_classification",
        messages,
        temperature: 0,
        responseFormat: { type: "json_object" },
        timeoutMs: Number(readRuntimeEnv("DEEPSEEK_COMPANY_CATEGORY_TIMEOUT_MS") || 20000),
        context,
        signalWithTimeout,
        appendAuditEvent,
        fetchImpl,
        modelRequestUrl,
        recordUsage,
        readRuntimeEnv,
        auditMeta,
        usage: { type: "公司分类", meta: auditMeta },
        maxAttempts: readOptionalNumber(readRuntimeEnv("DEEPSEEK_MODEL_MAX_ATTEMPTS")),
        retryDelayMs: readOptionalNumber(readRuntimeEnv("DEEPSEEK_MODEL_RETRY_DELAY_MS")),
        httpErrorLabel: "Company category classifier",
        beforeSuccessSettlement: checkpoint
          ? ({ value }) => checkpoint.save(value).catch(error => {
            throw Object.assign(error, { code: "COMPANY_DIRECTORY_CLASSIFICATION_CHECKPOINT_UNCONFIRMED" });
          })
          : undefined,
        parseResponse: (body) => {
          const normalized = normalizeCompanyDirectoryCategoryResult(
            parseJsonObject(body.choices?.[0]?.message?.content || "{}"),
            candidates,
            normalizedTaxonomy
          );
          if (!normalized.categories.length) throw new Error("Company category classifier returned no valid categories");
          return {
            version: 1,
            method: "ai",
            model: config.model || "",
            classifiedAt: now(),
            sourceSignature,
            taxonomySignature,
            ...normalized
          };
        }
      });
      return result.value;
    } catch (error) {
      if (context.signal?.aborted || isAbortError?.(error)) throw error;
      await audit.record("company.directory_category_classification.failed", {
        actor: context.actor || "公司目录分类",
        companyId: company.id || "",
        companyName: company.title || "",
        reason: error.message || String(error)
      }).catch(() => {});
      return null;
    }
  }

  return { classifyCompanyDirectory };
}

function buildCompanyDirectoryCategoryMessages(company = {}, candidates = []) {
  const candidateText = candidates.map((item, index) => `${index + 1}. ${item.level1} / ${item.level2}`).join("\n");
  return [
    {
      role: "system",
      content: [
        "你负责从允许分类中判断公司的主营业务分类，只能输出一个最主要分类。",
        "必须检查完整分类树，不得因为正文碰巧出现某个词就选择该分类，也不得输出第二分类。",
        "分类名称代表宽口径业务簇，应先判断主营业务是否被已有分类语义包含，不要求公司原文与分类名称逐字一致。",
        "例如环境检测、污水或固废处理、污染治理与资源化利用都属于“新能源与双碳 / 环保与资源循环”；传统文化、身心成长等文化综合服务属于“文娱与内容 / 文化服务”。",
        "核心原则：分类描述公司对外提供、销售或研发的核心产品和服务，而不是公司内部采用的辅助技术。",
        "必须区分主营赛道与市场切入、数据验证、试点或商业化入口。面向某类客户或先从某个场景切入，不等于公司主营属于该消费场景。",
        "例如抗衰老药企先从宠物药切入以积累数据、验证管线，仍应归为创新药，不应选择宠物分类；只有核心产品长期主要服务宠物消费市场时，才选择宠物。",
        "如果资料表述为‘基于、采用、利用、融合、接入、借助’某技术，且没有把该技术本身作为产品、平台或服务对外提供，不得选择对应技术分类。",
        "例如卫星公司用大模型处理遥感数据，仍是卫星公司，不是大模型公司；药企使用 AI 研发药物，通常仍是药企。",
        "“大模型”只适用于把自研基础模型、通用模型、模型 API 或 MaaS 模型服务作为核心对外交付的公司；睡眠、医疗、教育、消费、硬件等产品即使由大模型驱动，也不是大模型公司。",
        "“AI 应用”只适用于把 AI 软件或 AI 服务本身作为核心交付的公司；完整消费硬件即使内置 AI，也应按消费电子等产品赛道分类。",
        "销售智能床垫、智能枕头、可穿戴设备等面向消费者的完整智能硬件，应归为消费电子；设备内置或使用多模态传感器，不代表公司主营传感器。",
        "“传感器”只适用于把传感器、传感芯片或传感器模组作为核心产品对外销售的上游厂商。",
        "钱包、账户、资产、链、隐私计算等词出现在产品功能或技术实现中，不代表主营属于 Web3；只有公司对外核心交付链上协议、加密资产钱包、DeFi、RWA 代币化或区块链基础设施时才能选择 Web3。",
        "面向军方、国防机构或防务客户提供武器装备、防空拦截、军用指挥控制、抗干扰导航或无人作战系统的公司，应优先检查“国防与安全”分类；不得因其同时使用 AI、机器人、航空航天或能源技术而忽略国防主营。",
        "只有现有二级分类在语义上确实不能覆盖核心交付对象时，才选择“其他 / 未明确领域”，并在 taxonomyGap 中提出一个更合适的二级分类；不得选择一个仅仅相近的错误分类。",
        "taxonomyGap 只允许在主分类为“其他 / 未明确领域”时提出；level1 必须是现有一级分类，proposedLevel2 应是稳定赛道名称而非公司名、产品名或过窄功能。",
        "优先依据一句话简介、主营业务、核心产品、商业模式和公司定位；技术平台描述只能辅助判断。",
        "输出 JSON：{\"categories\":[{\"level1\":\"\",\"level2\":\"\",\"confidence\":0.0,\"reason\":\"主营依据\"}],\"rejected\":[{\"level1\":\"\",\"level2\":\"\",\"reason\":\"排除原因\"}],\"taxonomyGap\":null}。",
        "需要新二级分类时 taxonomyGap 输出：{\"level1\":\"现有一级分类\",\"proposedLevel2\":\"建议二级分类\",\"confidence\":0.0,\"reason\":\"现有分类为何不适合及主营证据\"}。",
        "confidence 必须是 0 到 1；reason 使用简短中文且必须引用输入中可核验的业务事实。"
      ].join("\n")
    },
    {
      role: "user",
      content: [
        `公司：${company.title || ""}`,
        `一句话简介：${compact(company.summary, 1200)}`,
        `公司简介：${compact(company.sections?.公司简介, 2000)}`,
        `核心业务：${compact(company.sections?.核心业务, 1600)}`,
        `产品与服务：${compact(company.sections?.产品与服务, 1600)}`,
        `商业模式：${compact(company.sections?.商业模式, 1200)}`,
        `公司定位：${compact(company.sections?.公司定位, 1200)}`,
        "",
        "允许分类：",
        candidateText
      ].join("\n")
    }
  ];
}

function expandTaxonomyCandidates(taxonomy = []) {
  return normalizeCompanyTaxonomy(taxonomy).flatMap((item) => item.level2.map((level2) => ({
    level1: item.level1,
    level2
  })));
}

function normalizeCompanyDirectoryCategoryResult(parsed = {}, candidates = [], taxonomy = []) {
  const allowed = new Map(candidates.map((item) => [`${item.level1}/${item.level2}`, item]));
  const normalizeItems = (items, includeConfidence) => {
    const seen = new Set();
    return (Array.isArray(items) ? items : []).map((item) => {
      const level1 = String(item?.level1 || "").trim();
      const level2 = String(item?.level2 || "").trim();
      const key = `${level1}/${level2}`;
      if (!allowed.has(key) || seen.has(key)) return null;
      seen.add(key);
      const normalized = { level1, level2, reason: compact(item?.reason, 240) };
      if (includeConfidence) normalized.confidence = clampConfidence(item?.confidence);
      return normalized;
    }).filter(Boolean);
  };
  const categories = normalizeItems(parsed.categories, true).filter((item) => item.confidence >= 0.6).slice(0, 1);
  return {
    categories,
    rejected: normalizeItems(parsed.rejected, false),
    taxonomyGap: normalizeTaxonomyGap(parsed.taxonomyGap, categories, taxonomy)
  };
}

function normalizeTaxonomyGap(value = null, categories = [], taxonomy = []) {
  if (!value || typeof value !== "object") return null;
  const primary = categories[0];
  if (primary?.level1 !== "其他" || primary?.level2 !== "未明确领域") return null;
  const normalizedTaxonomy = normalizeCompanyTaxonomy(taxonomy);
  const level1 = compact(value.level1, 60);
  const proposedLevel2 = compact(value.proposedLevel2, 60);
  const confidence = clampConfidence(value.confidence);
  const parent = normalizedTaxonomy.find((item) => item.level1 === level1);
  if (!parent || !proposedLevel2 || parent.level2.includes(proposedLevel2) || confidence < 0.8) return null;
  return {
    level1,
    proposedLevel2,
    confidence,
    reason: compact(value.reason, 240)
  };
}

function clampConfidence(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.max(0, Math.min(1, number));
}

function compact(value, maxLength) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, maxLength);
}

function readOptionalNumber(value) {
  if (value === "" || value === null || value === undefined) return undefined;
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
}

module.exports = {
  createCompanyDirectoryCategoryClassifierService,
  buildCompanyDirectoryCategoryMessages,
  expandTaxonomyCandidates,
  normalizeCompanyDirectoryCategoryResult,
  normalizeTaxonomyGap
};
