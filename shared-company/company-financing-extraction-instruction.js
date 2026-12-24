const {
  FINANCING_HISTORY_SECTION,
  CURRENT_FINANCING_SECTION
} = require("./company-financing-constants.js");

function buildFinancingExtractionInstruction(section = FINANCING_HISTORY_SECTION, options = {}) {
  const normalizedSection = section === CURRENT_FINANCING_SECTION ? CURRENT_FINANCING_SECTION : FINANCING_HISTORY_SECTION;
  const isCurrent = normalizedSection === CURRENT_FINANCING_SECTION;
  const columns = isCurrent
    ? "date, round, amount, transactionQualifier, equityInvestors, debtProviders, otherParticipants, valuation, useOfFunds"
    : "date, round, amount, transactionQualifier, equityInvestors, debtProviders, otherParticipants, valuation";
  const fieldValueSchema = `{"text":"可读正文或 Markdown 表格","formatted":{"kind":"financingData","section":"${normalizedSection}","events":[{"type":"financing_round","date":"2026年6月","round":"A轮","amount":"1亿元","transactionQualifier":"首次关闭","equityInvestors":"股权投资方A、股权投资方B","debtProviders":"贷款机构C","otherParticipants":"","valuation":"投后估值10亿元"${isCurrent ? ',"useOfFunds":"研发和市场拓展"' : ""}]}}`;
  const outputSchema = options.grouped ? `{"${normalizedSection}":${fieldValueSchema}}` : fieldValueSchema;
  return [
    `${normalizedSection}字段必须输出结构化融资数据。`,
    `输出 JSON 对象格式：${outputSchema}。`,
    `formatted 是权威数据源；events 先按事件分类，type 只能是 financing_round、ipo、listing、partnership、grant、equity_change、other；financing_round、ipo、listing 会渲染进 ${normalizedSection}。`,
    `兼容旧字段 rounds，但 rounds 只放融资/IPO/上市记录，每条记录字段为 ${columns}。`,
    "必须区分股权投资方、债务资金方和其他交易参与者；首次关闭、第二次关闭、追加关闭、最终关闭等交割阶段只能写入 transactionQualifier，禁止写入任一参与方字段。",
    "参与方必须是来源明确点名且明确参与本事件的组织或个人；现有投资者、其他投资方、某贷款机构等未命名群体不得输出为参与方。",
    "不要把表格标题、说明文字、备注写进 events/rounds；没有值写空字符串或省略。",
    isCurrent
      ? "本轮融资只放最新一轮已完成融资/IPO/上市；已上市公司最新融资事件通常可写 IPO；不要罗列历史轮次，合作订单、授权交易、管线合作不能写入本轮融资。"
      : "融资历史只放已完成历史融资轮次及 IPO/上市；不要把合作订单、授权交易、管线合作写进历史轮次；招股书里的“增资、历次增资、股权转让、注册资本变更、认缴/实缴出资”是工商/股权变动，不是融资轮次，不能写入 round。"
  ].join("\n");
}

module.exports = { buildFinancingExtractionInstruction };
