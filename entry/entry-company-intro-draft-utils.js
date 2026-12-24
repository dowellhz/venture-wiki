"use strict";

function isStructuredCompanyIntro(text) {
  return (String(text || "").match(/(?:^|\n)\d{1,2}\.\s*(一句话简介|公司基本信息|创始团队|公司定位|产品与服务|技术与能力|商业模式|市场与行业|客户与案例|经营进展|融资与股东)/g) || []).length >= 3;
}

function buildCompanyIntroFromDraftSections(draft) {
  const sections = draft.sections || {};
  const oneLine = firstUsableText(sections.公司简介, draft.summary, draft.companyIntro);
  const blocks = [
    ["1. 一句话简介", oneLine],
    ["3. 创始团队", sections.创始团队 || sections.CEO],
    ["4. 公司定位", firstUsableText(sections.公司定位, sections.行业地位, draft.summary)],
    ["5. 产品与服务", sections.产品与服务 || sections.核心业务],
    ["7. 商业模式", sections.商业模式],
    ["8. 市场与行业", sections.行业地位],
    ["10. 经营进展", sections.经营进展 || sections.近期动态],
    ["11. 融资与股东", [sections.本轮融资, sections.融资历史].filter(isUsableCompanyIntroBlock).join(" ")]
  ].filter(([, value]) => isUsableCompanyIntroBlock(value));
  return blocks.map(([heading, value]) => `${heading}\n${value}`).join("\n\n");
}

function firstUsableText(...values) {
  return values.find(isUsableCompanyIntroBlock) || "";
}

function isUsableCompanyIntroBlock(value) {
  const text = String(value || "").trim();
  return text.length >= 12 &&
    !/当前来源未找到|需补充材料|人工核验|暂无可用信息/.test(text) &&
    !/空白入库|记者|报道|财经APP|递表港交所|新闻标题|21世纪经济报道|新浪|腾讯新闻|审校/.test(text);
}

module.exports = {
  isStructuredCompanyIntro,
  buildCompanyIntroFromDraftSections
};
