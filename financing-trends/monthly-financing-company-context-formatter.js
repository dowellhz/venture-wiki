"use strict";

function formatMonthlyFinancingCompanyContext(context = {}) {
  const companies = Array.isArray(context.companies) ? context.companies : [];
  if (!context.policy && !companies.length) return "";
  const lines = [
    `资料优先级：${context.policy === "ingested_company_first" ? "已入库公司优先" : "未指定"}`,
    `融资样本 ${Number(context.eventCount || 0)} 起；关联入库公司 ${Number(context.linkedCompanyCount ?? context.linkedEventCount ?? 0)} 家；本次注入 ${Number(context.includedCompanyCount || companies.length)} 家。`,
    "使用规则：行业判断、商业化比较和重点公司分析应优先使用下列系统入库公司上下文；入库公司不少于 3 家时，重点公司及核心论点中的公司案例至少三分之二来自这些公司。正文不得使用“资料包公司”“入库公司”或“系统档案公司”等内部来源标签，直接展示公司名称和分析。外部搜索可以补充新公司或行业背景，但必须标为外部补充案例，不能加入本期融资统计，也不能无来源覆盖系统档案。"
  ];
  for (const company of companies) {
    lines.push("", `### ${company.companyName || "未命名公司"}（${company.region || "地区未标注"}）`);
    lines.push(`- 入库记录：${company.profileType || ""}/${company.companyId || ""}`);
    lines.push(`- 选取原因：${formatReasons(company.selectionReasons)}`);
    const financing = company.financingEvent || {};
    lines.push(`- 本期融资：${[financing.date, financing.round, financing.amount].filter(Boolean).join("；") || "未披露"}${formatInvestors(financing.investors)}`);
    for (const field of Object.values(company.fields || {})) {
      if (field?.content) lines.push(`- ${field.label || "档案字段"}：${field.content}`);
    }
    if (Array.isArray(company.sources) && company.sources.length) {
      lines.push(`- 档案来源：${company.sources.map((source) => `${source.title || "来源"} ${source.url}`).join("；")}`);
    }
  }
  for (const warning of context.warnings || []) lines.push("", `资料包提示：${warning}`);
  return lines.join("\n").trim();
}

function formatReasons(reasons = []) {
  const labels = {
    top_amount: "大额融资",
    early_stage: "早期融资",
    recent: "近期代表",
    sample_coverage: "样本覆盖"
  };
  return (Array.isArray(reasons) ? reasons : []).map((reason) => labels[reason] || reason).join("、") || "样本覆盖";
}

function formatInvestors(investors = []) {
  const list = Array.isArray(investors) ? investors.filter(Boolean) : [];
  return list.length ? `；投资方：${list.join("、")}` : "";
}

module.exports = { formatMonthlyFinancingCompanyContext };
