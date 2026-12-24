"use strict";

const {
  createMeetingSumPdfCoverageService,
  stripInternalClaimMarkers
} = require("./meeting-sum-pdf-coverage-service.js");
const { renderMarkdownPdf } = require("../report/markdown-pdf-renderer.js");

const SECTION_LABELS = Object.freeze({
  snapshot: "一页公司摘要",
  companyBasic: "公司基本信息",
  positioning: "公司定位与客户问题",
  leadership: "创始人与核心团队",
  products: "产品与服务",
  technology: "核心技术研究",
  customers: "客户与案例",
  businessModel: "商业模式",
  goToMarket: "销售与市场进入",
  marketCompetition: "市场与竞争格局",
  operations: "经营进展与关键指标",
  financials: "财务情况",
  funding: "融资历史与当前融资",
  strategy: "战略规划",
  risks: "风险、矛盾与待核实事项"
});

function createMeetingSumPdfService({
  pdfRenderer = renderMarkdownPdf,
  coverageService = createMeetingSumPdfCoverageService(),
  now = () => new Date().toISOString()
} = {}) {
  async function renderReportPdf(report = {}) {
    if (!report.companyName) return { ok: false, error: "公司研究报告缺少目标公司" };
    try {
      const markdown = buildMeetingSumMarkdown(report);
      const title = `${report.companyName}公司概要与会议内容报告`;
      const buffer = await pdfRenderer({
        document: {
          title,
          subject: title,
          generatedAt: report.generatedAt || now()
        },
        markdown,
        profile: "research"
      });
      if (!buffer?.length || buffer.subarray(0, 4).toString() !== "%PDF") {
        return { ok: false, error: "公司研究 PDF 生成结果无效" };
      }
      const coverage = await coverageService.inspect({ buffer, report });
      if (!coverage?.ok) {
        return {
          ok: false,
          error: coverage?.error || "公司研究 PDF 内容覆盖检查失败",
          details: coverage?.details || {}
        };
      }
      return {
        ok: true,
        buffer,
        markdown,
        coverage: {
          checkedCount: Number(coverage.checkedCount || 0),
          pageCount: Number(coverage.pageCount || 0),
          blankPages: coverage.blankPages || []
        },
        filename: `${safeFilename(report.companyName)}-公司概要与会议内容-v${report.version || 1}.pdf`
      };
    } catch (error) {
      return { ok: false, error: error.message || String(error) };
    }
  }

  return { renderReportPdf };
}

function buildMeetingSumMarkdown(report = {}) {
  const sources = Array.isArray(report.sources) ? report.sources : [];
  const sourceNumberById = new Map(sources.map((source, index) => [source.id, index + 1]));
  const claimById = new Map((report.claims || []).map((claim) => [claim.id, claim]));
  const qualityFindings = qualityFindingLines(report.quality);
  const sections = Object.entries(SECTION_LABELS).flatMap(([key, label], index) => {
    const items = Array.isArray(report.sections?.[key]) ? report.sections[key] : [];
    if (!items.length) return [];
    const sectionClaims = sectionClaimRows(items, claimById);
    return [
      index === 1 ? "<!-- pagebreak -->" : "",
      `## ${label}`,
      "",
      ...items.map((item) => formatReportItem(
        item,
        claimById,
        sourceNumberById
      )),
      "",
      formatSectionEvidenceSummary(sectionClaims, sourceNumberById),
      ""
    ];
  });
  return [
    `# ${report.companyName || "目标公司"}公司概要与会议内容报告`,
    "",
    `报告版本：v${report.version || 1}`,
    `生成时间：${formatDateTime(report.generatedAt)}`,
    `来源材料：${report.sourceDocument?.filename || ""}`,
    `报告状态：${statusLabel(report.status)}`,
    "",
    "> 本报告以用户上传会议材料为线索，并使用公开互联网资料补充核实。公司自述、外部支持、分析判断和来源冲突已分层；没有可靠信息的字段保持为空。",
    "",
    ...(qualityFindings.length ? [
      "## 风险与质量提示",
      "",
      "> 下列提示不会阻止报告文件交付；请结合来源和核实状态使用。",
      "",
      ...qualityFindings,
      ""
    ] : []),
    ...sections,
    "<!-- pagebreak -->",
    "",
    "## 信息缺口与研究覆盖",
    "",
    ...coverageLines(report.coverage),
    "",
    "## 来源与核实记录",
    "",
    "> 正文仅展示来源角标；本节集中列出来源详情和相关事实的核实状态。",
    "",
    ...sourceLines(sources, report.claims),
    "",
    "## 数据冲突",
    "",
    ...conflictLines(report.conflicts, claimById, sourceNumberById)
  ].join("\n");
}

function formatReportItem(item, claimById, sourceNumberById) {
  const claims = (item.claimIds || []).map((id) => claimById.get(id)).filter(Boolean);
  const kindPrefix = item.kind === "analysis" ? "分析判断：" : item.kind === "conflict" ? "来源冲突：" : "";
  const markers = formatSourceMarkers(claims, sourceNumberById);
  const text = stripInternalClaimMarkers(String(item.text || "").trim());
  return `- ${kindPrefix}${text}${markers ? ` ${markers}` : ""}`;
}

function formatSourceMarkers(claims, sourceNumberById) {
  const numbers = new Set();
  for (const claim of claims) {
    for (const sourceId of claim.sourceRefs || []) {
      const number = sourceNumberById.get(sourceId);
      if (number) numbers.add(number);
    }
  }
  return [...numbers].sort((left, right) => left - right)
    .map((number) => `[S${number}]`)
    .join("");
}

function sectionClaimRows(items, claimById) {
  const ids = new Set(items.flatMap((item) => item.claimIds || []));
  return [...ids].map((id) => claimById.get(id)).filter(Boolean);
}

function formatSectionEvidenceSummary(claims, sourceNumberById) {
  const markers = formatSourceMarkers(claims, sourceNumberById)
    .replaceAll("][", "]、[");
  const verification = verificationCountSummary(claims);
  const parts = [
    markers ? `本节来源：${markers}` : "",
    verification ? `核验：${verification}` : "",
    "详情见文末“来源与核实记录”"
  ].filter(Boolean);
  return `> ${parts.join("；")}。`;
}

function verificationCountSummary(claims) {
  const labels = {
    unverified: "未独立核实",
    source_consistent: "口径一致但独立性不足",
    cross_supported: "已交叉支持",
    authoritative_record: "已获权威记录支持",
    conflicted: "存在冲突"
  };
  const counts = new Map();
  for (const claim of claims) {
    const label = labels[claim.verificationStatus];
    if (label) counts.set(label, (counts.get(label) || 0) + 1);
  }
  return [...counts.entries()].map(([label, count]) => `${count} 项${label}`).join("，");
}

function coverageLines(values = []) {
  const gaps = (Array.isArray(values) ? values : []).filter((item) => item.status !== "covered");
  if (!gaps.length) return ["- 已记录的研究主题均有可用材料或公开来源。"];
  return gaps.map((item) => {
    const status = ({
      not_mentioned: "PDF 未提及",
      not_found: "定向检索未找到可靠信息",
      search_failed: "外部检索或审校失败",
      not_applicable: "不适用"
    })[item.status] || item.status;
    return `- ${item.domain}：${status}${item.reason ? `；${item.reason}` : ""}`;
  });
}

function qualityFindingLines(value = {}) {
  const findings = Array.isArray(value?.findings) ? value.findings : [];
  const groups = new Map();
  for (const item of findings.filter((finding) => (
    finding?.blocking
    || ["critical", "high", "warn", "warning"].includes(
      String(finding?.severity || "").toLowerCase()
    )
  ))) {
    const severity = ({
      critical: "严重",
      high: "高",
      warn: "提示",
      warning: "提示"
    })[String(item?.severity || "").toLowerCase()] || "提示";
    const message = String(item?.message || "").trim();
    if (!message) continue;
    const key = `${severity}|${normalizeQualityFindingMessage(message)}`;
    const current = groups.get(key) || {
      severity,
      message,
      count: 0,
      domains: new Set()
    };
    current.count += Math.max(1, Number(item?.occurrenceCount || 0));
    const domains = Array.isArray(item?.domains) && item.domains.length
      ? item.domains
      : [item?.domain];
    for (const value of domains) {
      const domain = qualityDomainLabel(value);
      if (domain) current.domains.add(domain);
    }
    groups.set(key, current);
  }
  return [...groups.values()].map((group) => {
    const scope = formatQualityFindingScope([...group.domains]);
    const count = group.count > 1 ? `（涉及 ${group.count} 项）` : "";
    return `- ${group.severity}${scope}：${group.message}${count}`;
  });
}

function normalizeQualityFindingMessage(value = "") {
  return String(value || "")
    .replace(/\s+/g, " ")
    .replace(/[。.!！]+$/u, "")
    .trim();
}

function qualityDomainLabel(value = "") {
  const domain = String(value || "").trim();
  if (!domain) return "";
  return SECTION_LABELS[domain] || ({
    identity: "公司身份",
    sourceDocument: "会议材料",
    report: "报告结构",
    material: "会议材料",
    research: "外部研究",
    verification: "事实核验"
  })[domain] || domain;
}

function formatQualityFindingScope(domains = []) {
  if (!domains.length) return "";
  if (domains.length <= 4) return `｜${domains.join("、")}`;
  return `｜${domains.slice(0, 4).join("、")}等 ${domains.length} 个栏目`;
}

function sourceLines(sources = [], claims = []) {
  if (!sources.length) return ["- 无可展示来源。"];
  return sources.map((source, index) => {
    const relatedClaims = claims.filter((claim) => (claim.sourceRefs || []).includes(source.id));
    const pages = [...new Set(relatedClaims.map((claim) => Number(claim.page || source.page || 0))
      .filter((page) => page > 0))]
      .sort((left, right) => left - right);
    const parts = [
      `[S${index + 1}]`,
      source.title || source.filename || source.publisher || "未命名来源",
      sourceTypeLabel(source.sourceType),
      pages.length ? `引用页：${pages.map((page) => `第 ${page} 页`).join("、")}` : "",
      relatedClaims.length ? `核验：${verificationCountSummary(relatedClaims)}` : "",
      source.url || ""
    ].filter(Boolean);
    return `> ${parts.join(" · ")}`;
  });
}

function conflictLines(conflicts = [], claimById, sourceNumberById) {
  if (!conflicts.length) return ["- 未发现需要并列展示的数据冲突。"];
  return conflicts.map((conflict) => {
    const claims = (conflict.claimIds || []).map((id) => claimById.get(id)).filter(Boolean);
    const values = claims.map((claim) => {
      const refs = (claim.sourceRefs || []).map((id) => sourceNumberById.get(id))
        .filter(Boolean).map((number) => `[S${number}]`).join("、");
      return `${claim.text}${refs ? `（${refs}）` : ""}`;
    });
    return `- ${conflict.metric || conflict.domain}：${values.join("；")}`;
  });
}

function sourceTypeLabel(value) {
  return ({
    user_pdf: "用户 PDF",
    regulatory: "监管记录",
    registry: "企业登记",
    patent: "专利记录",
    paper: "论文",
    standard: "标准",
    company_official: "公司官方",
    management_statement: "管理层陈述",
    investor: "投资方",
    customer: "客户",
    partner: "合作方",
    media: "媒体",
    database: "数据库",
    web: "网页"
  })[value] || "公开来源";
}

function statusLabel(value) {
  return ({
    processing: "处理中",
    generated: "已生成",
    published: "已自动发布",
    needs_review: "需要人工核验",
    failed_retriable: "失败，可重试"
  })[value] || String(value || "");
}

function formatDateTime(value) {
  const date = new Date(value || "");
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString("zh-CN", { hour12: false });
}

function safeFilename(value) {
  return String(value || "company")
    .replace(/[\\/:*?"<>|]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}

module.exports = {
  SECTION_LABELS,
  buildMeetingSumMarkdown,
  createMeetingSumPdfService,
  qualityFindingLines
};
