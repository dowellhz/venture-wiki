"use strict";
const { createDerivedArtifactDescriptor } = require("../shared/derived-artifact-model.js");
const { resolveModelRequestUrl } = require("./model-request-utils.js");
function buildMarkdownPolishMessages(payload = {}, { maxInputChars = 120000, fixedLayoutTypes = "行业、速递、人物或政策法规" } = {}) {
  const markdown = String(payload.markdown || "").trim();
  return [
            {
              role: "system",
              content: [
                "你是企业 Wiki 的 Markdown 编辑器，负责把附件解析出的正文整理为可发布文章。",
                "只基于用户提供的原文，不新增事实，不写“当前来源未找到”等占位句。",
                `如果条目类型是${fixedLayoutTypes}，只做版面整理，不要抽取成固定栏目，不要拆成行业定义/人物简介/政策摘要等结构字段。`,
                "必须尽量保留原文全文：不要摘要化，不要压缩篇幅，不要删除有意义的章节、段落、事实、数据、日期、机构、人名、产品名、表格和引用线索。",
                "允许做的事只有：修复 OCR 断行、页码/页眉页脚噪声、重复标题、无意义空行、Markdown 标题层级和表格排版。",
                "输出纯 Markdown 正文，不要 JSON，不要解释。"
              ].join("\n")
            },
            {
              role: "user",
              content: [
                `条目类型：${payload.type || "资料"}`,
                `条目标题：${payload.title || payload.material?.title || "未命名资料"}`,
                "",
                "请将下面原文整理成结构清晰、可直接阅读的 Markdown 文章。不要改写成摘要，尽量保留全文内容：",
                "",
                markdown.slice(0, maxInputChars)
              ].join("\n")
            }
        ];
}

function buildMarkdownSummaryMessages(payload = {}, { maxInputChars = 60000 } = {}) {
  const markdown = String(payload.markdown || "").trim();
  return [
            {
              role: "system",
              content: [
                "你是企业 Wiki 的摘要编辑。",
                "只基于用户提供的正文总结，不新增事实。",
                "输出 1-3 句话中文摘要，覆盖主题、范围、核心判断和关键数据；不要输出标题、列表、Markdown 表格或解释。"
              ].join("\n")
            },
            {
              role: "user",
              content: [
                `条目类型：${payload.type || "资料"}`,
                `条目标题：${payload.title || payload.material?.title || "未命名资料"}`,
                "",
                "请根据下面正文生成摘要：",
                "",
                markdown.slice(0, maxInputChars)
              ].join("\n")
            }
        ];
}

function markdownGenerationRevisions({ config, modelRequestUrl = resolveModelRequestUrl, readRuntimeEnv, fixedLayoutTypes, context = {} }) {
  const shared = { model: config.model, provider: config.provider || config.providerId, endpoint: modelRequestUrl(config),
    enabled: config.requiresApiKey === false || Boolean(config.apiKey || readRuntimeEnv("DEEPSEEK_API_KEY")),
    temperature: 0.1, outputTokenLimit: context.modelCallOutputTokenLimit };
  return Object.fromEntries([["polish", buildMarkdownPolishMessages, "MARKDOWN_POLISH_MAX_INPUT_CHARS", 120000],
    ["summary", buildMarkdownSummaryMessages, "MARKDOWN_SUMMARY_MAX_INPUT_CHARS", 60000]].map(([stage, build, env, fallback]) => {
    const maxInputChars = Number(readRuntimeEnv(env) || fallback);
    return [stage, createDerivedArtifactDescriptor({ artifactType: "markdown-model-stage", transformKey: stage, transformVersion: 1,
      dependencies: { ...shared, maxInputChars, prompt: build({}, { maxInputChars, fixedLayoutTypes }) } }).revision];
  }));
}
module.exports = { buildMarkdownPolishMessages, buildMarkdownSummaryMessages, markdownGenerationRevisions };
