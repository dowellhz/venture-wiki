"use strict";

const PLAYBOOKS = Object.freeze({
  ai_infrastructure: freezePlaybook({
    key: "ai_infrastructure",
    label: "AI 基础设施",
    focus: "判断集群工程能力是否转化为可复现性能、软件收入和持续毛利，而不是一次性交付规模。",
    productMetrics: ["GPU/加速卡规模", "MFU", "SLA", "网络时延与丢包", "训练恢复时间", "软件收入占比", "单集群毛利"],
    technicalArtifacts: ["论文", "独立测评", "客户生产案例", "开源项目", "专利", "互操作认证"],
    peerDimensions: ["网络技术路线", "调度与通信栈", "软硬件边界", "客户自建替代", "部署规模", "毛利与资本占用"],
    valuationMethods: ["PS", "EV/Sales", "调整后PE", "收入增速-毛利率矩阵"]
  }),
  semiconductor_hardware: freezePlaybook({
    key: "semiconductor_hardware",
    label: "半导体与硬件",
    focus: "验证产品架构、量产良率和客户设计导入能否形成规模收入及可持续毛利。",
    productMetrics: ["制程", "良率", "BOM", "产能", "ASP", "设计导入", "库存周转", "质保损失"],
    technicalArtifacts: ["芯片测评", "专利", "认证", "标准", "拆解报告", "客户导入案例"],
    peerDimensions: ["性能功耗", "制程与供应链", "产品周期", "客户认证", "单位成本", "库存风险"],
    valuationMethods: ["PS", "EV/EBITDA", "PE", "周期中枢盈利"]
  }),
  enterprise_software: freezePlaybook({
    key: "enterprise_software",
    label: "企业软件",
    focus: "验证增长来自可续费的软件产品，而不是定制实施、硬件转售或资本化投入。",
    productMetrics: ["ARR", "净收入留存", "续费率", "订阅收入占比", "毛利率", "CAC回收期", "实施周期"],
    technicalArtifacts: ["产品测评", "开源项目", "安全认证", "客户案例", "专利", "开发者生态"],
    peerDimensions: ["部署方式", "定价", "迁移成本", "开源替代", "客户留存", "渠道效率"],
    valuationMethods: ["EV/ARR", "PS", "Rule of 40", "自由现金流收益率"]
  }),
  biotech: freezePlaybook({
    key: "biotech",
    label: "生物医药",
    focus: "以临床证据、知识产权和商业化概率评估管线价值，避免用在研数量代替成功概率。",
    productMetrics: ["临床阶段", "主要终点", "入组进度", "安全性", "专利期限", "授权条款", "现金跑道"],
    technicalArtifacts: ["临床试验", "同行评议论文", "专利", "监管沟通", "会议摘要", "授权交易"],
    peerDimensions: ["作用机制", "适应症", "临床阶段", "疗效安全性", "专利期限", "商业化伙伴"],
    valuationMethods: ["rNPV", "管线分部估值", "现金调整市值", "可比授权交易"]
  }),
  consumer_retail: freezePlaybook({
    key: "consumer_retail",
    label: "消费与零售",
    focus: "拆分门店、渠道和品牌投放后的真实同店增长、复购与库存质量。",
    productMetrics: ["同店增长", "复购率", "客单价", "门店回收期", "库存周转", "折扣率", "渠道毛利"],
    technicalArtifacts: ["消费者测评", "抽检认证", "渠道数据", "门店样本", "商标专利", "供应链审计"],
    peerDimensions: ["价格带", "渠道结构", "同店效率", "库存", "营销投入", "品牌复购"],
    valuationMethods: ["PE", "EV/EBITDA", "PS", "单店价值"]
  }),
  generic: freezePlaybook({
    key: "generic",
    label: "通用企业",
    focus: "围绕产品收入、商业质量、竞争替代、现金流和估值边界形成可证伪判断。",
    productMetrics: ["收入增速", "毛利率", "客户集中度", "续约/复购", "经营现金流", "资本开支"],
    technicalArtifacts: ["客户案例", "第三方测评", "专利", "认证", "行业标准", "公开产品资料"],
    peerDimensions: ["产品范围", "客户结构", "商业模式", "增长", "毛利", "现金流"],
    valuationMethods: ["PS", "PE", "EV/EBITDA", "自由现金流收益率"]
  })
});

const KEY_ALIASES = Object.freeze({
  ai: "ai_infrastructure",
  ai_infra: "ai_infrastructure",
  ai_infrastructure: "ai_infrastructure",
  compute_infrastructure: "ai_infrastructure",
  semiconductor: "semiconductor_hardware",
  hardware: "semiconductor_hardware",
  semiconductor_hardware: "semiconductor_hardware",
  saas: "enterprise_software",
  software: "enterprise_software",
  enterprise_software: "enterprise_software",
  biotech: "biotech",
  biopharma: "biotech",
  consumer: "consumer_retail",
  retail: "consumer_retail",
  consumer_retail: "consumer_retail",
  generic: "generic"
});

function resolveProspectusIndustryPlaybook(value = "") {
  const normalized = String(value || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  return PLAYBOOKS[KEY_ALIASES[normalized]] || PLAYBOOKS.generic;
}

function listProspectusIndustryPlaybooks() {
  return Object.values(PLAYBOOKS);
}

function formatPlaybooksForPrompt() {
  return listProspectusIndustryPlaybooks().map((item) => ({
    key: item.key,
    label: item.label,
    focus: item.focus,
    productMetrics: item.productMetrics
  }));
}

function freezePlaybook(value) {
  return Object.freeze({
    ...value,
    productMetrics: Object.freeze(value.productMetrics),
    technicalArtifacts: Object.freeze(value.technicalArtifacts),
    peerDimensions: Object.freeze(value.peerDimensions),
    valuationMethods: Object.freeze(value.valuationMethods)
  });
}

module.exports = {
  listProspectusIndustryPlaybooks,
  resolveProspectusIndustryPlaybook,
  formatPlaybooksForPrompt
};
