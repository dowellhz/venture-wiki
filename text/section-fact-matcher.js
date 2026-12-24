"use strict";

function createSectionFactMatcher({
  intakeRules = {},
  matchSectionRule,
  normalizeFactSentence,
  isMetadataSentence,
  isWebsiteBoilerplateLine,
  dedupeSentences
} = {}) {
  function filterSectionFacts(name, text) {
    if (name === "公司简介") return text;
    if (name === "观点") {
      return dedupeSentences(splitSectionFragments(text)).join(" ");
    }
    const fragments = splitSectionFragments(text);
    const kept = fragments.filter((fragment) => sectionFragmentMatches(name, fragment));
    return dedupeSentences(kept).join(" ");
  }

  function splitSectionFragments(text) {
    return String(text || "")
      .split(/\n+/)
      .flatMap((line) => line.match(/[^。！？!?；;]+[。！？!?；;]?/g) || [line])
      .map((item) => normalizeFactSentence(item))
      .filter((item) => item.length >= 6)
      .filter((item) => !isMetadataSentence(item))
      .filter((item) => !isWebsiteBoilerplateLine(item));
  }

  function sectionFragmentMatches(name, fragment) {
    const text = String(fragment || "");
    const contactNoise = /商业合作|招聘咨询|媒体联系|政府事务|销售咨询|廉洁举报|合规举报|@|电话|地址|扫码|社交平台|登录|免费注册|返回顶部/i;
    if (contactNoise.test(text)) return false;
    if (/^[A-Za-z0-9\s.,:;'"()[\]—-]+(?:\[[SR]\d+\]\s*)*$/i.test(text)) return false;
    if (name === "行业地位" && /(创始人|联合创始人|CTO|CEO|毕业|博士|团队负责人|领投|融资|投资方)/i.test(text)) return false;
    if (name === "竞争对手" && /竞争力|差异化竞争力/.test(text)) return false;
    if (name === "近期动态" && /目标|计划|未来|长期|短期/.test(text) && !/20\d{2}年\d{1,2}月/.test(text)) return false;
    const configuredRule = findSectionRule(name);
    if (configuredRule) return matchSectionRule(text, configuredRule);
    const checks = {
      CEO: /(CEO|首席执行官|创始人兼\s*CEO|负责人|总经理)/i,
      投资领域: /(AI|人工智能|大模型|智能体|Agent|AIGC|机器人|具身智能|半导体|芯片|企业服务|SaaS|先进制造|新能源|汽车|医疗|消费|金融科技|文娱|教育|Web3|农业|航天|低空|物流|供应链|城市科技|虚拟人|数字人)/i,
      创始团队: /(创始人|联合创始人|创始团队|核心团队|高管|CFO|COO|CTO|VP|团队背景|教授|清华|复旦|实验室|product lead|tech lead|团队成员)/i,
      核心业务: /(产品|业务|平台|工具|功能|服务|agent|workflow|模型|系统|API|存储|数据|对象|文件|块|一体机|机器人|智能体|可信|infra|量子|灵巧手|WALL)/i,
      商业模式: /(商业模式|定价|收费|付费|订阅|销售收入|客户付费|商业化|用户人群|消费者|项目制|授权|API\s*调用|服务费用|收取费用|政企客户|客户|解决方案|软件|一体机)/i,
      融资历史: /(融资|投资|估值|领投|跟投|天使|Pre-?A|A轮|B轮|种子轮|投资方|股权|deal|ESOP)/i,
      财务与经营数据: /(ARR|收入|营收|利润|毛利|成本|现金流|注册资本|付费用户|客户数|订单|GMV|经营数据)/i,
      行业地位: /(第一|领先|全球领先|排名|奖|认可|市场地位|行业地位|头部|龙头|创纪录|唯一|国内最早)/i,
      竞争对手: /(竞争对手|竞品|对手|相比|替代|模仿|抄袭|价格战|Comfyui|Lib TV|国外竞争对手)/i,
      近期动态: /(20\d{2}年\d{1,2}月|近日|近期|上线|推出|发布|宣布|获得|完成|合作|融资|工商变更|启动会)/i,
      风险与问题: /(风险|挑战|困难|不确定|担心|无法|缺少|不足|流失|战略混乱|价格战|合规|restructuring|失控|reward hack|难题)/i,
      观点: /(认为|判断|建议|目标|希望|未来|战略|观点|哲学|导向|计划|看好|担忧|预计|类比)/i
    };
    return checks[name] ? checks[name].test(text) : true;
  }

  function findSectionRule(name) {
    const sectionRules = intakeRules.sectionRules || {};
    for (const rules of Object.values(sectionRules)) {
      if (rules?.[name]) return rules[name];
    }
    return intakeRules.companySections?.[name] || null;
  }

  function typeSpecificMismatch(name, text) {
    const checks = {
      CEO: /(CEO|首席执行官|创始人兼\s*CEO|负责人|总经理)/i,
      投资领域: /(一级类目|二级类目|AI|人工智能|大模型|智能体|Agent|AIGC|机器人|具身智能|半导体|芯片|企业服务|SaaS|先进制造|新能源|汽车|医疗|消费|金融科技|文娱|教育|Web3|农业|航天|低空|物流|供应链|城市科技|虚拟人|数字人)/i,
      创始团队: /(创始人|联合创始人|创始团队|核心团队|高管|CFO|COO|CTO|VP|团队背景|教授|清华|复旦|实验室|product lead|tech lead)/i,
      核心业务: /(产品|业务|平台|工具|功能|服务|agent|workflow|模型|系统|API|视频|图片|文本|机器人|智能体|可信|infra)/i,
      商业模式: /(商业模式|定价|收费|付费|订阅|销售|客户|商业化|用户人群|消费者|项目制|授权|API\s*调用)/i,
      融资历史: /(融资|投资|估值|领投|跟投|天使|Pre-?A|A轮|B轮|种子轮|投资方|股权|deal|ESOP)/i,
      财务与经营数据: /(ARR|收入|营收|利润|毛利|成本|现金流|注册资本|付费用户|客户数|订单|GMV|经营数据)/i,
      行业地位: /(第一|领先|全球|世界|排名|奖|认可|市场地位|行业地位|头部|龙头|创纪录)/i,
      竞争对手: /(竞争对手|竞品|竞对|对手|替代方案|替代产品|主要玩家|同类公司|同行公司|竞争格局(?:包括|：)|相比|模仿|抄袭|价格战|Comfyui|Lib TV)/i,
      近期动态: /(20\d{2}年|近日|近期|目前|上线|推出|发布|宣布|获得|完成|合作|融资|工商变更)/i,
      风险与问题: /(风险|问题|挑战|困难|不确定|担心|无法|缺少|不足|流失|战略混乱|价格战|合规|restructuring)/i,
      观点: /(认为|判断|建议|目标|希望|未来|战略|观点|哲学|导向|计划|看好|担忧)/i
    };
    const check = checks[name];
    return Boolean(check && !check.test(text));
  }

  return {
    filterSectionFacts,
    splitSectionFragments,
    sectionFragmentMatches,
    findSectionRule,
    typeSpecificMismatch
  };
}

module.exports = {
  createSectionFactMatcher
};
