(function initCompanySectionResponsibility(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.WikiCompanySectionResponsibility = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function createCompanySectionResponsibility() {
  "use strict";

  const COMPANY_SECTION_RESPONSIBILITIES = Object.freeze({
    公司简介: "只用 1-2 句回答公司是谁、做什么、服务谁或什么场景；不展开产品清单、团队履历、融资历史和经营里程碑。",
    公司定位: "只写目标市场、目标客户、核心场景、解决的问题和差异化定位；不重复产品参数、商业模式、融资或经营进展。",
    核心业务: "只写公司的业务主线、关键能力链和主要经营活动；可概括产品类别，但具体产品名、功能、形态和认证阶段归入「产品与服务」。",
    产品与服务: "逐项写有证据的产品或服务名称、用途、交付形态、适用客户/场景及验证或注册阶段；不重复公司定位、团队、融资和通用经营总结。",
    技术与产品壁垒: "区分当前产品优势与可持续壁垒；只写有来源支持的核心技术、知识产权、专有数据、性能验证、工程交付、认证准入、网络效应、切换成本或规模效应，并说明形成壁垒的机制、可复制边界和反证。不得把专利数量、公司自称领先、单一功能或团队背景直接等同于壁垒。",
    商业模式: "只写付款方、收入来源、定价/付费方式、渠道、销售和交付方式；不复述产品功能或客户合作里程碑。",
    竞争格局与差异化: "写清直接竞品、间接替代或客户自建方案、所处分层和关键比较维度，再归纳有证据的差异化与相对弱点；不得把公司宣传口号写成客观优势，没有可核验竞品或比较证据时留空。",
    经营进展: "只写带明确时间、阶段或状态变化的经营里程碑，例如发布、验证、注册、量产、交付、签约和客户拓展结果；不复述完整产品清单、团队背景、融资历史、风险清单或下一步计划。",
    近期动态: "只写近期发生且有明确时间的外部事件；与「经营进展」重合时保留事件摘要，不再次展开业务背景。",
    风险与问题: "只写有证据的企业风险、触发事实和可能影响；不混入一般观点、未来计划或资料缺口。",
    观点: "只写分析判断、战略解读和投资关注点；事实本身应留在对应栏目，不整段复制事实栏目。"
  });

  const COMPANY_INTRO_MODULES_BY_SECTION = Object.freeze({
    公司简介: Object.freeze(["一句话简介", "公司简介"]),
    CEO: Object.freeze(["CEO"]),
    创始团队: Object.freeze(["创始团队"]),
    核心业务: Object.freeze(["核心业务"]),
    公司定位: Object.freeze(["公司定位"]),
    产品与服务: Object.freeze(["产品与服务"]),
    技术与产品壁垒: Object.freeze(["技术与产品壁垒"]),
    客户与案例: Object.freeze(["客户与案例"]),
    "客户/案例": Object.freeze(["客户与案例"]),
    商业模式: Object.freeze(["商业模式"]),
    竞争格局与差异化: Object.freeze(["竞争格局与差异化"]),
    经营进展: Object.freeze(["经营进展"])
  });

  function companySectionResponsibility(section) {
    return COMPANY_SECTION_RESPONSIBILITIES[String(section || "").trim()] || "";
  }

  function companyIntroModulesForSection(section) {
    return [...(COMPANY_INTRO_MODULES_BY_SECTION[String(section || "").trim()] || [])];
  }

  function comparableCompanySectionText(value) {
    return String(value || "")
      .replace(/[\s，。；、:：,.!?！？"'“”‘’（）()【】\[\]\-—_]+/g, "")
      .toLowerCase();
  }

  function companySectionOverlap(leftValue, rightValue, { shingleSize = 6 } = {}) {
    const left = comparableCompanySectionText(leftValue);
    const right = comparableCompanySectionText(rightValue);
    if (!left || !right) return 0;
    if (left === right) return 1;
    const leftShingles = textShingles(left, shingleSize);
    const rightShingles = textShingles(right, shingleSize);
    if (!leftShingles.size || !rightShingles.size) return 0;
    let intersection = 0;
    const smaller = leftShingles.size <= rightShingles.size ? leftShingles : rightShingles;
    const larger = smaller === leftShingles ? rightShingles : leftShingles;
    for (const shingle of smaller) {
      if (larger.has(shingle)) intersection += 1;
    }
    return intersection / smaller.size;
  }

  function textShingles(text, size) {
    if (text.length <= size) return new Set([text]);
    const result = new Set();
    for (let index = 0; index <= text.length - size; index += 1) {
      result.add(text.slice(index, index + size));
    }
    return result;
  }

  return {
    COMPANY_INTRO_MODULES_BY_SECTION,
    COMPANY_SECTION_RESPONSIBILITIES,
    comparableCompanySectionText,
    companyIntroModulesForSection,
    companySectionOverlap,
    companySectionResponsibility
  };
});
