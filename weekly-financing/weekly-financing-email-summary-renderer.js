"use strict";

const { normalizeReportVariant, normalizeWeeklyDigestRegion } = require("./weekly-financing-region.js");

function renderWeeklyDigestSummaryMarkdown(digest = {}) {
  digest = normalizeWeeklyDigestRegion(digest);
  const regionLabel = isAiDigest(digest) ? "AI 行业" : isHealthcareDigest(digest) ? "医疗行业" : isOverseasOnlyDigest(digest) ? "海外" : isCnOnlyDigest(digest) ? "中国" : "国内与海外";
  const lines = [
    `# ${digest.subject || digest.title || `本周${regionLabel}投融资速递`}`,
    "",
    `${digest.from || ""} 至 ${digest.to || ""}`.trim(),
    "",
    "## 摘要",
    "",
    ...bulletList(digest.summaryBullets),
    "",
    "## 资本趋势",
    "",
    ...bulletList(renderInvestorThemeLines(digest).slice(0, 5)),
    "",
    "## 重点公司",
    "",
    ...renderKeyCompanyLines(digest.keyCompanies),
    "",
    "完整速递内容已生成 PDF，并随邮件附件发送。"
  ];
  return compactMarkdown(lines);
}

function renderWeeklyDigestSummaryHtml(digest = {}) {
  digest = normalizeWeeklyDigestRegion(digest);
  const heading = buildHeroHeading(digest);
  return [
    "<!doctype html>",
    "<html>",
    "<head>",
    "<meta charset=\"utf-8\">",
    "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">",
    `<title>${escapeHtml(digest.subject || digest.title || "本周投融资速递")}</title>`,
    "<style>",
    "body{margin:0;background:#fff;color:#151922;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,'PingFang SC','Microsoft YaHei',sans-serif;line-height:1.65}",
    ".wrap{max-width:980px;margin:0 auto;padding:42px 44px 56px}",
    ".hero{padding-bottom:22px;border-bottom:1px solid #e3e6ea}",
    "h1{margin:0 0 8px;font-size:30px;line-height:1.25;font-weight:800;letter-spacing:0;color:#121722}",
    ".subtitle{margin:0 0 4px;font-size:20px;line-height:1.45;color:#151922;font-weight:500}",
    ".period{margin:0 0 16px;font-size:16px;color:#151922}",
    ".accent{height:3px;background:#d79a00;width:100%;max-width:840px}",
    ".lead{margin:20px 0 26px;font-size:16px;color:#202632}",
    ".section{border-top:1px solid #e3e6ea;padding-top:20px;margin-top:22px}",
    "h2{margin:0 0 12px;font-size:22px;line-height:1.35;font-weight:800;color:#151922}",
    "ul{margin:0;padding-left:22px}",
    "li{margin:8px 0;font-size:16px;color:#202632}",
    ".footer{border-top:1px solid #e3e6ea;margin-top:26px;padding-top:18px;color:#5d6878;font-size:14px}",
    "@media(max-width:640px){.wrap{padding:28px 22px 42px}h1{font-size:25px}.subtitle{font-size:18px}li,.lead{font-size:15px}}",
    "</style>",
    "</head>",
    "<body>",
    "<div class=\"wrap\">",
    "<div class=\"hero\">",
    `<h1>${escapeHtml(heading.title)}</h1>`,
    heading.subtitle ? `<p class=\"subtitle\">${escapeHtml(heading.subtitle)}</p>` : "",
    heading.period ? `<p class=\"period\">${escapeHtml(heading.period)}</p>` : "",
    "<div class=\"accent\"></div>",
    "</div>",
    `<p class=\"lead\">${escapeHtml(buildLeadLine(digest))}</p>`,
    renderSectionHtml("摘要", digest.summaryBullets),
    renderSectionHtml("资本趋势", renderInvestorThemeLines(digest).slice(0, 5)),
    renderSectionHtml("重点公司", renderKeyCompanyLines(digest.keyCompanies).map((line) => line.replace(/^-\s*/, ""))),
    "<p class=\"footer\">完整速递内容已生成 PDF，并随邮件附件发送。</p>",
    "</div>",
    "</body>",
    "</html>"
  ].join("\n");
}

function buildHeroHeading(digest = {}) {
  const subject = String(digest.subject || digest.title || "本周投融资速递").trim();
  const parts = subject.split("｜").map((part) => part.trim()).filter(Boolean);
  const title = parts.length >= 2 ? `${parts[0]}｜${parts[1]}` : subject.replace(/（[^）]+）$/, "").trim();
  const subtitle = parts.length >= 3 ? parts.slice(2).join("｜").replace(/（[^）]+）$/, "").trim() : "";
  const period = digest.from && digest.to ? `(${digest.from} 至 ${digest.to})` : "";
  return { title, subtitle, period };
}

function buildLeadLine(digest = {}) {
  const total = Number(digest.trendSnapshot?.totalEvents || 0);
  const cn = Array.isArray(digest.cnEvents) ? digest.cnEvents.length : 0;
  const overseas = Array.isArray(digest.overseasEvents) ? digest.overseasEvents.length : 0;
  const disclosed = Number(digest.trendSnapshot?.disclosedCount || 0);
  if (total || cn || overseas) {
    const scope = isAiDigest(digest) ? "AI 主营公司" : isHealthcareDigest(digest) ? "医疗健康相关" : isCnOnlyDigest(digest) || (cn && !overseas) ? "中国" : isOverseasOnlyDigest(digest) || (overseas && !cn) ? "海外" : "国内与海外";
    const regionBreakdown = buildRegionBreakdown({ cn, overseas });
    return `本周共跟踪到 ${total || cn + overseas} 起值得关注的${scope}融资事件${regionBreakdown}，${disclosed} 起披露了融资金额。`;
  }
  return "本周投融资速递已生成，完整内容请查看随邮件附上的 PDF。";
}

function buildRegionBreakdown({ cn = 0, overseas = 0 } = {}) {
  if (cn && overseas) return `，其中国内 ${cn} 起，海外 ${overseas} 起`;
  return "";
}

function renderSectionHtml(title, items = []) {
  const list = Array.isArray(items) && items.length ? items : ["暂无明确内容。"];
  return [
    "<section class=\"section\">",
    `<h2>${escapeHtml(title)}</h2>`,
    "<ul>",
    ...list.map((item) => `<li>${escapeHtml(String(item || "").replace(/^-\s*/, ""))}</li>`),
    "</ul>",
    "</section>"
  ].join("\n");
}

function renderKeyCompanyLines(companies = []) {
  if (!companies?.length) return ["- 本周暂无足够来源支撑的重点公司。"];
  return companies.slice(0, 5).map((company) => {
    const name = company.companyName || company.name || "未命名公司";
    const round = company.round || company.fundingRound || "";
    const amount = company.amount || company.fundingAmount || "";
    const industry = company.industry || company.sector || "";
    return `- ${[name, round, amount, industry].filter(Boolean).join("｜")}`;
  });
}

function renderSignalAlertLines(alerts = []) {
  if (!Array.isArray(alerts) || !alerts.length) return ["本周暂未形成明确异常信号。"];
  return alerts.map((item) => `${item.title || "信号"}：${item.detail || ""}`.trim());
}

function renderInvestorThemeLines(digest = {}) {
  const themes = Array.isArray(digest.investmentThemes?.themes) ? digest.investmentThemes.themes : [];
  if (!themes.length) return renderSignalAlertLines(digest.signalAlerts);
  return themes.map((theme) => (
    `${theme.name || "候选方向"}：${theme.trendInterpretation || theme.sharedPattern || "待研究"}；证据公司：${theme.companyNames?.join("、") || "待核验"}；当前仅为${themeMaturityLabel(theme.maturity)}。`
  ));
}

function themeMaturityLabel(value = "") {
  return ({
    candidate_new_direction: "候选新方向",
    existing_direction_shift: "结构变化假设",
    established: "已确认趋势",
    uncertain: "待观察信号"
  })[value] || "待观察信号";
}

function bulletList(items = []) {
  return (Array.isArray(items) && items.length ? items : ["暂无明确摘要。"]).map((item) => `- ${item}`);
}

function compactMarkdown(lines = []) {
  return lines
    .map((line) => String(line || "").trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .concat("\n");
}

function isOverseasOnlyDigest(digest = {}) {
  return normalizeReportVariant(digest.variant || digest.region) === "overseas";
}

function isCnOnlyDigest(digest = {}) {
  return digest.variant === "cn" || digest.region === "cn";
}

function isHealthcareDigest(digest = {}) {
  return digest.variant === "healthcare";
}

function isAiDigest(digest = {}) {
  return digest.variant === "ai";
}

function escapeHtml(value = "") {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

module.exports = {
  renderWeeklyDigestSummaryMarkdown,
  renderWeeklyDigestSummaryHtml
};
