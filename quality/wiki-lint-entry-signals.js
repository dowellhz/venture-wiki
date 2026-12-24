"use strict";

function detectCompanyFieldGaps(entry) {
  const text = [entry.summary || "", entry.companyIntro || "", ...Object.values(entry.sections || {})].join("\n");
  const checks = [
    ["公司全称", /公司名称[:：]|全称[:：]|有限公司|股份有限公司/],
    ["成立时间", /成立(?:时间)?[:：]?\s*\d{4}年?|创立(?:于)?\s*\d{4}年?/],
    ["总部/所在地", /总部|所在地|位于|坐落|办公地|注册地/],
    ["官网", /官网|官方网站|www\.|https?:\/\//i],
    ["CEO/创始团队", /CEO|首席执行官|创始人|联合创始人|董事长|核心团队|创始团队|教授团队|管理团队/],
    ["核心业务", /核心业务|主营|产品|服务|解决方案|平台/],
    ["融资/股东", /融资|投资方|股东|轮融资|持股|入股/],
    ["客户/案例", /客户|案例|服务.*企业|合作伙伴|落地/]
  ];
  return checks.filter(([, pattern]) => !pattern.test(text)).map(([name]) => name);
}

function hasStaleClaim(entry, nowValue) {
  const text = [entry.summary || "", entry.companyIntro || "", ...Object.values(entry.sections || {})].join("\n");
  if (!/(最新|目前|当前|近日|近期|今年|现已|正在|持续|已成为)/.test(text)) return false;
  const updatedAt = Date.parse(entry.updatedAt || entry.createdAt || "");
  const nowMs = Date.parse(nowValue || new Date().toISOString());
  if (!Number.isFinite(updatedAt) || !Number.isFinite(nowMs)) return false;
  return nowMs - updatedAt > 180 * 24 * 60 * 60 * 1000;
}

module.exports = {
  detectCompanyFieldGaps,
  hasStaleClaim
};
