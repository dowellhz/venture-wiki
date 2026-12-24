function buildRetrievalQueries(material, templates = {}) {
  const companyName = String(material.companyName || "").trim();
  const title = String(material.title || "").replace(/\.[^.]+$/, "");
  const sectionNames = Object.values(templates).flat();
  const subject = companyName || title;
  const base = [
    `${subject} 公司简介 核心产品 业务 客户 团队 融资 财务 行业地位 风险`,
    `${subject} CEO 创始人 创始团队 高管 管理团队`,
    `${subject} 核心业务 产品 服务 平台 技术 解决方案 商业模式`,
    `${subject} 本轮融资 融资历史 投资方 估值 股权 可转债`,
    `${subject} 收入 营收 利润 毛利 客户数 合同额 经营数据`,
    `${subject} 行业地位 市场份额 排名 竞争对手 风险 问题`
  ];
  return Array.from(new Set([...base, ...sectionNames.map((name) => `${subject} ${name}`)]))
    .filter((text) => String(text || "").trim())
    .slice(0, 24)
    .map((text) => ({ text }));
}

module.exports = { buildRetrievalQueries };
