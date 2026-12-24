"use strict";

const COMPANY_ORGANIZATION_TYPE_PATTERN = "公司|企业|服务商|供应商|开发商|研发商|运营商|集成商|平台|厂商|机构|实验室|研究院|研究所";
const COMPANY_DEFINITION_RE = new RegExp(
  `(?:是|为)(?:一(?:家|间))?[^。！？!?；;]{1,120}(?:${COMPANY_ORGANIZATION_TYPE_PATTERN})|(?:专注|聚焦|面向|提供|从事)[^。！？!?；;]{0,120}(?:产品|服务|解决方案|平台|技术|业务|研发|生产|销售)`
);
const COMPANY_NEWS_LEAD_RE = /^(?:消息称|据[^，。]{0,20}(?:报道|透露|援引)|传|网传|市场消息|知情人士|新闻|来源\d*[:：]?)/;
const COMPANY_CAPITAL_MARKET_RE = /(?:IPO|上市|递交|聆讯|募资|融资|获投|投资|领投|跟投|估值|募股|招股)/i;

module.exports = {
  COMPANY_CAPITAL_MARKET_RE,
  COMPANY_DEFINITION_RE,
  COMPANY_NEWS_LEAD_RE,
  COMPANY_ORGANIZATION_TYPE_PATTERN
};
