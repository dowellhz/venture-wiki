"use strict";

const MarkdownIt = require("markdown-it");
const { Result } = require("../shared/result.js");
const { US_COMPANY_CORE_DETAIL_SECTIONS } = require("./profile-builder.js");
const markdown = new MarkdownIt({ html: false, linkify: false });

function createUsCompanyPipelineDraftViewService({ store }) {
  async function readDraft({ ownerId, kind = "publish" }) {
    if (!ownerId) return Result.fail("Candidate or company id required", { status: 400 });
    if (!store?.readLatestPipelineCheckpoint) return Result.fail("Draft store unavailable", { status: 503 });
    const namespace = kind === "supplement" ? "sourceSupplement" : "usCompanyPublish";
    const row = await store.readLatestPipelineCheckpoint({ namespace, ownerId });
    if (!row) return Result.fail("尚无已保存的生成进度", { status: 404 });
    const checkpoint = row.data || {};
    const artifacts = checkpoint.artifactsByStage || {};
    const profile = artifacts.rebuilt?.company || artifacts.classify?.company || artifacts.review?.candidate
      || artifacts.profile?.candidate || artifacts.generated?.enhanced
      || checkpoint.partialByStage?.profile || checkpoint.partialByStage?.generated || {};
    const sources = artifacts.prepared?.analysisSources || artifacts.profile?.sources || artifacts.sources?.sources || [];
    return Result.ok({ ownerId, kind, title: profile.title || profile.nameEn || profile.companyName || ownerId,
      summary: profile.summary || "", sections: profile.sections || {}, sources,
      status: row.status, nextStep: checkpoint.nextStep, failureReason: checkpoint.failureReason || "",
      completedStages: checkpoint.completedStages || [], updatedAt: row.updated_at || checkpoint.updatedAt,
      retryCount: checkpoint.retryCount || 0, budget: checkpoint.budget || {},
      manualRetryGrant: checkpoint.manualRetryGrant || null,
      warnings: profile.warnings || profile.qualityWarnings || [],
      partial: !artifacts.profile && !artifacts.generated && !artifacts.rebuilt && !artifacts.classify });
  }
  async function handle(res, url) {
    const result = await readDraft({ ownerId: url.searchParams.get("id"), kind: url.searchParams.get("kind") });
    res.writeHead(result.ok ? 200 : result.status || 500, {
      "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'self'",
      "X-Content-Type-Options": "nosniff"
    });
    res.end(renderDraft(result));
    return true;
  }
  return { readDraft, renderDraft, handle };
}

function renderDraft(result) {
  const escape = (value) => markdown.utils.escapeHtml(String(value ?? ""));
  if (!result.ok) return `<html lang="zh-CN"><meta charset="utf-8"><title>生成草稿</title><p>${escape(result.error)}</p></html>`;
  const sections = US_COMPANY_CORE_DETAIL_SECTIONS.map((title) => `<section><h2>${escape(title)}</h2>${markdown.render(
    typeof result.sections[title] === "string" ? result.sections[title] : "尚未生成或暂无证据。"
  )}</section>`).join("");
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${escape(result.title)} · 生成草稿</title><style>body{max-width:960px;margin:40px auto;padding:0 20px;font:16px/1.7 system-ui;color:#172334}section{border-top:1px solid #ddd}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:6px}pre{white-space:pre-wrap}a{overflow-wrap:anywhere}</style></head><body>
    <h1>${escape(result.title)}</h1><p>${result.partial ? "生成中的内容，尚未完成全部栏目。" : "已保存的生成结果；此页面不代表已经发布。"}</p>
    <p>更新时间：${escape(result.updatedAt)} · 累计执行 ${escape(result.retryCount)} 次 · 自动尝试上限 ${escape(result.budget.maxAttempts)} 次</p>
    ${result.manualRetryGrant ? `<p>最近手动续跑：${escape(result.manualRetryGrant.grantedAt)}，操作人：${escape(result.manualRetryGrant.actor)}</p>` : ""}
    <p>下一步：${escape(result.nextStep || "流程已完成")}。需要重试时，请返回雷达候选操作区；已完成内容将按兼容版本复用。</p>
    ${result.failureReason ? `<p role="alert">停止原因：${escape(result.failureReason)}</p>` : ""}
    ${markdown.render(result.summary)}${sections}<h2>来源</h2><ul>${result.sources.map((source) => `<li>${escape(source.title || source.sourceTitle || "来源")}：${escape(source.url || source.sourceUrl || "")}</li>`).join("")}</ul>
    ${result.warnings.length ? `<h2>质量提示</h2><pre>${escape(JSON.stringify(result.warnings, null, 2))}</pre>` : ""}</body></html>`;
}

module.exports = { createUsCompanyPipelineDraftViewService, renderDraft };
