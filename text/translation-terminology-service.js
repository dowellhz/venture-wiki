"use strict";

const PRESERVED_TRANSLATION_TERMS = [
  { pattern: /\bAI\s+Agents\b/gi, canonical: "AI Agents" },
  { pattern: /\bAI\s+Agent\b/gi, canonical: "AI Agent" },
  { pattern: /\bAgentic\s+AI\b/gi, canonical: "Agentic AI" },
  { pattern: /\bAI\s+Infra\b/gi, canonical: "AI Infra" },
  { pattern: /\bAI\s+Copilot\b/gi, canonical: "AI Copilot" },
  { pattern: /\bAgentic\s+RAG\b/gi, canonical: "Agentic RAG" },
  { pattern: /\bGraph\s+RAG\b/gi, canonical: "Graph RAG" },
  { pattern: /\bHugging\s+Face\b/gi, canonical: "Hugging Face" },
  { pattern: /\bChatGPT\b/gi, canonical: "ChatGPT" },
  { pattern: /\bOpenAI\b/gi, canonical: "OpenAI" },
  { pattern: /\bDeepSeek\b/gi, canonical: "DeepSeek" },
  { pattern: /\bLangChain\b/gi, canonical: "LangChain" },
  { pattern: /\bLangGraph\b/gi, canonical: "LangGraph" },
  { pattern: /\bPostgreSQL\b/gi, canonical: "PostgreSQL" },
  { pattern: /\bKubernetes\b/gi, canonical: "Kubernetes" },
  { pattern: /\bDocker\b/gi, canonical: "Docker" },
  { pattern: /\bCopilot\b/gi, canonical: "Copilot" },
  ...createCanonicalTerms([
    "AIGC", "GenAI", "RAG", "MCP", "MLOps", "LLMOps", "DevTools",
    "SaaS", "PaaS", "IaaS", "MaaS", "ASIC", "FPGA",
    "EDA", "CAD", "CAE", "CAM", "MES", "CRM", "ERP", "DeFi", "Web3", "PoC", "MVP",
    "GPT", "Claude", "Gemini"
  ]),
  ...createCanonicalTerms(["LLM", "VLM", "SLM", "API", "SDK", "GPU", "NPU", "CPU"], { allowPlural: true })
];

function createCanonicalTerms(terms = [], { allowPlural = false } = {}) {
  return terms.map((term) => ({
    pattern: new RegExp(`\\b${escapeRegExp(term)}${allowPlural ? "(s)?" : ""}\\b`, "gi"),
    canonical: allowPlural
      ? (_match, pluralSuffix) => `${term}${pluralSuffix ? "s" : ""}`
      : term
  }));
}

function protectTranslationTerminology(text = "") {
  let protectedText = String(text || "");
  const mappings = [];
  for (const term of PRESERVED_TRANSLATION_TERMS) {
    protectedText = protectedText.replace(term.pattern, (...matches) => {
      const placeholder = `⟦EW_TERM_${mappings.length}⟧`;
      const canonical = typeof term.canonical === "function"
        ? term.canonical(matches[0], matches[1])
        : term.canonical;
      mappings.push({ placeholder, canonical });
      return placeholder;
    });
  }
  return { text: protectedText, mappings };
}

function restoreTranslationTerminology(translatedText = "", protectedInput = {}) {
  let text = String(translatedText || "");
  const mappings = Array.isArray(protectedInput.mappings) ? protectedInput.mappings : [];
  for (const mapping of mappings) {
    if (countOccurrences(text, mapping.placeholder) !== 1) {
      throw new Error(`Translation changed protected terminology: ${mapping.canonical}`);
    }
    text = text.replace(mapping.placeholder, mapping.canonical);
  }
  if (/⟦EW_TERM_\d+⟧/.test(text)) {
    throw new Error("Translation introduced unknown terminology placeholders");
  }
  return text;
}

function buildTranslationTerminologyInstruction() {
  return [
    "形如 ⟦EW_TERM_数字⟧ 的技术术语占位符必须原样、原位置、逐个保留，不得翻译、改写、合并、删除或新增。",
    "技术名词使用官方拼写，尤其保持 AI Agent、Agentic AI、AI Infra、AI Copilot、AIGC、GenAI、LLM、RAG、MCP、MLOps、DevTools、SaaS、API、SDK 等原文；不得把 AI Agent 改成“AI 代理”“智能代理”或“代理型人工智能”。",
    "未受保护且已有稳定中文表达的普通技术概念仍应正常翻译，例如 foundation model、large language model、multimodal、embodied intelligence、workflow、fine-tuning、embedding 和 context window。"
  ].join("\n");
}

function buildGeneratedTerminologyInstruction() {
  return [
    "技术名词沿用来源中的官方英文或缩写，不要为了中文化而直译。",
    "尤其必须写 AI Agent，不得写“AI 代理”“智能代理”或“代理型人工智能”；AI Infra、AI Copilot、AIGC、GenAI、LLM、RAG、MCP、MLOps、DevTools、SaaS、API、SDK 等也保持官方写法。",
    "已有稳定中文表达的普通概念仍可使用中文，例如基础模型、大语言模型、多模态、具身智能、工作流、微调、向量嵌入和上下文窗口。"
  ].join("\n");
}

function normalizeGeneratedTerminology(text = "") {
  const normalizedAliases = String(text || "")
    .replace(/\bAI\s*代理/gi, "AI Agent")
    .replace(/代理型人工智能/g, "AI Agent")
    .replace(/(?:人工智能|智能)代理(?=平台|系统|产品|软件|技术|能力|服务|网络|基础设施|自动化|解决方案|[，。；、\s]|$)/g, "AI Agent")
    .replace(/\bAI\s*副驾驶/gi, "AI Copilot")
    .replace(/智能副驾驶(?=平台|系统|产品|软件|技术|能力|服务|[，。；、\s]|$)/g, "AI Copilot");
  const protectedInput = protectTranslationTerminology(normalizedAliases);
  return restoreTranslationTerminology(protectedInput.text, protectedInput);
}

function countOccurrences(text, value) {
  return String(text || "").split(value).length - 1;
}

function escapeRegExp(value) {
  return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

module.exports = {
  PRESERVED_TRANSLATION_TERMS,
  buildGeneratedTerminologyInstruction,
  buildTranslationTerminologyInstruction,
  normalizeGeneratedTerminology,
  protectTranslationTerminology,
  restoreTranslationTerminology
};
