"use strict";

const { createAuditRecorder } = require("../shared/service-decorators.js");

function createPageContentAiAuditService({
  structuredJsonModelService = null,
  appendAuditEvent = async () => {},
  maxExcerptChars = 5000
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);

  async function auditPage(page = {}, context = {}) {
    if (!structuredJsonModelService?.generateJson) {
      return unavailable("结构化模型服务未配置");
    }
    const text = String(page.text || page.rawMarkdown || "").trim();
    if (!text) return { available: true, valid: false, confidence: 1, reason: "正文为空" };
    const generated = await structuredJsonModelService.generateJson({
      label: "网页正文有效性审计",
      operation: "crawler_page_content_validation",
      prompt: buildPrompt(page, sampleContent(text, maxExcerptChars)),
      timeoutMs: 15000,
      maxTokens: 300,
      maxAttempts: 1,
      usageType: "联网检索",
      auditMeta: {
        url: String(page.url || "").slice(0, 500),
        extractionEngine: page.extractionEngine || "",
        textLength: text.length
      }
    }, context);
    if (!generated.ok) {
      await audit.record("crawler.page.ai_audit_unavailable", {
        actor: "网页正文审计",
        url: page.url || "",
        reason: generated.error || "模型调用失败"
      }).catch(() => {});
      return unavailable(generated.error || "模型调用失败");
    }
    if (typeof generated.value?.valid !== "boolean") {
      return unavailable("模型未返回 valid 布尔值");
    }
    const normalized = normalizeAudit(generated.value);
    await audit.record("crawler.page.ai_audited", {
      actor: "网页正文审计",
      url: page.url || "",
      valid: normalized.valid,
      confidence: normalized.confidence,
      reason: normalized.reason,
      model: generated.model || ""
    }).catch(() => {});
    return { available: true, ...normalized, model: generated.model || "" };
  }

  return { auditPage };
}

function buildPrompt(page, excerpt) {
  return [
    "你是网页正文有效性审计器。只输出 JSON。",
    "判断抽取文本是否包含该 URL 对应页面的真实、实质性内容。",
    "只有验证码、反爬墙、登录/付费墙且无正文、错误页、维护页、纯导航页、停放域名、",
    "未渲染 SPA 脚本壳或与标题明显无关的模板内容才判 valid=false。",
    "正文中夹有广告、菜单、Cookie 提示或“打开 App”提示，但仍有实质内容时必须 valid=true。",
    "输出：{\"valid\":true,\"confidence\":0.0,\"reason\":\"不超过30字\"}",
    JSON.stringify({
      url: page.url || "",
      finalUrl: page.finalUrl || "",
      title: page.title || "",
      extractionEngine: page.extractionEngine || "",
      text: excerpt
    })
  ].join("\n");
}

function normalizeAudit(value = {}) {
  return {
    valid: value.valid === true,
    confidence: clampConfidence(value.confidence),
    reason: String(value.reason || "").trim().slice(0, 120)
  };
}

function sampleContent(text, maxChars) {
  const value = String(text || "");
  const limit = Math.max(300, Number(maxChars) || 5000);
  if (value.length <= limit) return value;
  const partLength = Math.floor((limit - 30) / 3);
  const middleStart = Math.max(0, Math.floor((value.length - partLength) / 2));
  return [
    value.slice(0, partLength),
    "\n[正文中段]\n",
    value.slice(middleStart, middleStart + partLength),
    "\n[正文末段]\n",
    value.slice(-partLength)
  ].join("");
}

function unavailable(reason) {
  return {
    available: false,
    valid: null,
    confidence: 0,
    reason: String(reason || "审计服务不可用").slice(0, 200)
  };
}

function clampConfidence(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(1, number)) : 0;
}

module.exports = {
  buildPrompt,
  createPageContentAiAuditService,
  normalizeAudit,
  sampleContent
};
