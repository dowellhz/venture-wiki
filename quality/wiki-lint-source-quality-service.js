const { matchSourceCitations, stripAnyCitations } = require("../text/public.js");

function hasUsableSourceBody(source, minParsedTextLength) {
  if (String(source?.parsedText || "").trim().length >= minParsedTextLength) return true;
  return (source?.publicPages || []).some((page) => String(page.rawText || page.rawMarkdown || "").trim().length >= minParsedTextLength);
}

function dirtySourceScore(source) {
  const text = [
    source.summary || "",
    source.parsedText || "",
    ...(source.publicPages || []).flatMap((page) => [page.rawText || "", page.rawMarkdown || ""])
  ].join("\n");
  const reasons = [];
  if (/%[0-9A-F]{2}(?:%[0-9A-F]{2}){4,}/i.test(text)) reasons.push("URL 编码残留");
  if (/首页\s+新闻\s+(?:产品|体育\s+财经)|新浪首页|百度首页\s+登录\s+注册|Video Player is loading/i.test(text)) reasons.push("网页导航残留");
  if (/登录\s+注册\s+我的订单|购物车\s+询价订单|热门现货/i.test(text)) reasons.push("电商页面噪声");
  if (/source=pc_sina|utm_source=|access_token=|session=/i.test(text)) reasons.push("跟踪参数残留");
  const longNavigationLines = text.split(/\n+/).filter((line) => line.length > 160 && isLongNavigationLine(line)).length;
  if (longNavigationLines >= 2) reasons.push("长导航行过多");
  return { score: reasons.length, reasons };
}

function isLongNavigationLine(line) {
  const value = String(line || "");
  const navHits = ["首页", "新闻", "产品", "登录", "注册", "财经", "体育", "娱乐", "科技", "博客", "图片", "专栏", "更多", "收藏", "邮箱", "导航"].filter((word) => value.includes(word)).length;
  return navHits >= 4 || /(https?:\/\/|登录后参与讨论|忘记密码|立即注册|下次自动登录|我的收藏|移动客户端)/.test(value);
}

function stripCitations(text) {
  return stripAnyCitations(text).replace(/\s+/g, "");
}

function isSourceDumpCompanyIntro(text) {
  const value = String(text || "").trim();
  if (!value) return false;
  const sourceMarkers = matchSourceCitations(value).length;
  const templateSignals = (value.match(/\d{1,2}\.\s*(一句话简介|公司基本信息|创始团队|公司定位|产品与服务|技术与能力|商业模式|市场与行业|客户与案例|经营进展|融资与股东)/g) || []).length;
  return /javascript:|url=https?%3A|%[0-9A-F]{2}(?:%[0-9A-F]{2}){4,}|新浪首页|官网升级维护公告|系统升级中|投资者关系邮箱|业务联络邮箱/.test(value) ||
    (sourceMarkers >= 2 && templateSignals < 2 && /(记者|报道|财经APP|递表|港交所|新浪|21世纪经济报道|36氪|腾讯新闻|凤凰网|审校|你可能感兴趣)/.test(value));
}

function isUsableRebuildText(text) {
  const value = String(text || "").trim();
  if (!value) return false;
  if (/javascript:|url=https?%3A|%[0-9A-F]{2}(?:%[0-9A-F]{2}){4,}|新浪首页|你可能感兴趣|审校[:：]/.test(value)) return false;
  if (/当前来源未找到|需补充材料|人工核验/.test(value) && value.length < 120) return false;
  return true;
}

module.exports = {
  hasUsableSourceBody,
  dirtySourceScore,
  stripCitations,
  isSourceDumpCompanyIntro,
  isUsableRebuildText
};
