function normalizeTeamRole(value = "") {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (!text) return "";
  const compact = text.replace(/\s+/g, "");
  if (/董事长兼CEO|董事长.*首席执行官/i.test(compact)) return "董事长兼 CEO";
  if (/联合创始人兼CEO|联合创始人.*首席执行官/i.test(compact)) return "联合创始人兼 CEO";
  if (/创始人兼CEO|创始人.*首席执行官/i.test(compact)) return "创始人兼 CEO";
  if (/首席执行官|^CEO$/i.test(compact)) return "CEO";
  if (/首席技术官|^CTO$/i.test(compact)) return "CTO";
  if (/^CFO$/i.test(compact)) return "CFO";
  if (/^COO$/i.test(compact)) return "COO";
  if (/^CMO$/i.test(compact)) return "CMO";
  if (/^CPO$/i.test(compact)) return "CPO";
  if (/^CSO$/i.test(compact)) return "CSO";
  if (/联合创始人/.test(compact)) return "联合创始人";
  if (/创始人/.test(compact)) return "创始人";
  if (/董事长/.test(compact)) return "董事长";
  if (/总经理/.test(compact)) return "总经理";
  if (/首席科学家/.test(compact)) return "首席科学家";
  if (/技术负责人/.test(compact)) return "技术负责人";
  if (/研发负责人/.test(compact)) return "研发负责人";
  if (/产品负责人/.test(compact)) return "产品负责人";
  if (/科学家/.test(compact)) return "科学家";
  return "";
}

function normalizeCeoNames(names = []) {
  const seen = new Set();
  const result = [];
  for (const item of names || []) {
    const name = cleanPersonName(item);
    if (!isUsablePersonName(name) || seen.has(name)) continue;
    seen.add(name);
    result.push(name);
  }
  return result;
}

function splitPersonNames(value) {
  const text = String(value || "").trim();
  if (!looksLikePersonNameList(text)) return [];
  return text
    .replace(/（.*?）|\(.*?\)/g, "")
    .replace(/联合创始人兼|创始人兼|首席执行官|CEO|董事长|总经理|先生|女士|博士/g, " ")
    .split(/[,，、/；;和与&]|以及|及/)
    .map(cleanPersonName)
    .filter(isUsablePersonName);
}

function cleanPersonName(value) {
  return String(value || "")
    .replace(/^[\s:：\-]+|[\s:：\-]+$/g, "")
    .replace(/^(为|是|由)/, "")
    .replace(/(博士|院士|教授|先生|女士|带领|发起|和|与|及)$/, "")
    .replace(/(担任.*|负责.*|毕业.*|曾任.*|历任.*|创办.*|现任.*)$/g, "")
    .replace(/([\u4e00-\u9fa5]{2,3})(?:博|院|教|带|发|和|与|及)$/, "$1")
    .trim();
}

function looksLikePersonNameList(value = "") {
  const text = String(value || "").trim();
  if (!text || text.length > 80) return false;
  if (/[。！？\n]/.test(text)) return false;
  if (/研究|期间|此前|坚持|主导|负责|毕业|数据分析|工程学系|发表|认为|表示/.test(text)) return false;
  return true;
}

function isUsablePersonName(value) {
  const text = String(value || "").trim();
  if (text.length < 2 || text.length > 40) return false;
  if (/[。；;,，]/.test(text)) return false;
  if (/[.!?]/.test(text) && /\s(?:Dr|Prof|CEO|CTO|CFO|COO|CSO|Mr|Ms|Mrs)\b/i.test(text)) return false;
  if (isMissingInfoText(text)) return false;
  if (/未披露|未知|暂无|不详|创始团队|管理团队|核心团队|董事会|投资人|公司|当前来源|可确认信息|需补充|人工核验|相关|信息|人物|条目|资料|来源/.test(text)) return false;
  if (/团队|成员|项目|包括|负责|领域|拥有|组建|首席|兼|具有|超过|作为|来自|团队/.test(text)) return false;
  if (/在/.test(text)) return false;
  if (/^[\u4e00-\u9fa5]+$/.test(text) && /[的是为任担在]$/.test(text)) return false;
  if (/大学|学院|博士|硕士|本科|毕业|曾任|历任|负责|担任|期间|此前|坚持|研究|工程学系|数据分析|董事|经理|法定代表|创始人|首席执行官|CEO/.test(text)) return false;
  if (/\d|https?:|www\.|@/.test(text)) return false;
  return looksLikeHumanName(text);
}

function looksLikeHumanName(value = "") {
  const text = String(value || "").trim();
  if (/^[\u4e00-\u9fa5]+$/.test(text)) {
    if (!/^[\u4e00-\u9fa5]{2,4}$/.test(text)) return false;
    if (!looksLikeChinesePersonName(text)) return false;
    if (/^[人个项条名位]/.test(text)) return false;
    if (/^(信息|人物|团队|公司|来源|资料|简介|成员|高管|董事|经理|先生|女士)$/.test(text)) return false;
    return true;
  }
  if (/^[A-Za-z][A-Za-z.'-]*(?:\s+[A-Za-z][A-Za-z.'-]*){1,3}$/.test(text)) {
    const tokens = text.split(/\s+/).filter(Boolean);
    if (tokens.some((token) => /^(ceo|founder|company|team|profile|unknown|information|source|current|manager|director|dr|prof|mr|ms|mrs)$/i.test(token.replace(/\.+$/g, "")))) return false;
    if (tokens.slice(0, -1).some((token) => /\.$/.test(token) && token.length > 2)) return false;
    if (tokens.some((token) => token.length === 1)) return false;
    return true;
  }
  return false;
}

function looksLikeChinesePersonName(value = "") {
  const text = String(value || "").trim();
  const compoundSurnames = "欧阳|司马|上官|诸葛|东方|夏侯|尉迟|公孙|慕容|司徒|令狐|皇甫|宇文|长孙|申屠|钟离|轩辕|呼延|南宫|西门|端木";
  if (new RegExp(`^(?:${compoundSurnames})[\u4e00-\u9fa5]{1,2}$`).test(text)) return true;
  return /^[赵钱孙李周吴郑王冯陈褚卫蒋沈韩杨朱秦尤许何吕施张孔曹严华金魏陶姜戚谢邹喻柏水窦章云苏潘葛奚范彭郎鲁韦昌马苗凤花方俞任袁柳鲍史唐费廉岑薛雷贺倪汤滕殷罗毕郝邬安常乐于时傅皮卞齐康伍余元卜顾孟平黄和穆萧尹姚邵汪祁毛禹狄米贝明臧计伏成戴谈宋庞熊纪舒屈项祝董梁杜阮蓝闵席季麻强贾路娄危江童颜郭梅盛林刁钟徐邱骆高夏蔡田胡凌霍虞万支柯昝管卢莫经房裘缪干解应宗丁宣邓郁单杭洪包诸左石崔吉龚程邢裴陆荣翁荀羊於惠甄曲家封芮羿储靳汲邴糜松井段富巫乌焦巴弓牧隗山谷车侯宓蓬全郗班仰秋仲伊宫宁仇栾暴甘斜厉戎祖武符刘景詹束龙叶幸司韶黎白怀蒲台来从鄂索咸籍赖卓蔺屠蒙池乔阴胥能苍闻莘党翟谭贡劳逄姬申扶堵冉宰郦雍桑桂濮牛寿通边扈燕冀郏浦尚农温别庄晏柴瞿阎充慕连茹习宦艾鱼容向古易慎戈廖庾终暨居衡步都耿满弘匡国文寇广禄阙东殴殳沃利蔚越夔隆师巩厍聂晁勾敖融冷訾辛阚那简饶空曾毋沙乜养鞠须丰巢关蒯相查后荆红游竺权逯盖益桓公][\u4e00-\u9fa5]{1,2}$/.test(text);
}

function isMissingInfoText(value) {
  return /当前来源未找到|未找到.*可确认信息|可确认信息|需补充材料|人工核验|未披露|未知|暂无|不详/.test(String(value || ""));
}

function normalizeProfileText(value = "") {
  return String(value || "")
    .replace(/\s+/g, " ")
    .replace(/([。！？；])\s+/g, "$1")
    .trim();
}

function isUsableCeoProfileText(value = "", name = "") {
  const text = String(value || "").trim();
  if (!text || isMissingInfoText(text)) return false;
  if (!text.includes(String(name || "").trim())) return false;
  if (text.length < Math.max(12, String(name || "").length + 8)) return false;
  return /CEO|CTO|CFO|COO|首席执行官|首席技术官|董事长|创始人|创办|现任|曾任|毕业|博士|硕士|教授|负责人/.test(text);
}

function isRicherProfileText(candidate = "", current = "") {
  const next = String(candidate || "").trim();
  const existing = String(current || "").trim();
  if (!next) return false;
  if (!existing) return true;
  return next.length >= existing.length + 8 && !existing.includes(next);
}

function splitCompanyNames(value) {
  if (Array.isArray(value)) return value.flatMap(splitCompanyNames);
  return String(value || "").split(/[、;,，；]/).map((item) => item.trim()).filter(Boolean);
}

function normalizePersonName(value) {
  return String(value || "").toLowerCase().replace(/\s+/g, "").trim();
}

module.exports = {
  cleanPersonName,
  isMissingInfoText,
  isRicherProfileText,
  isUsableCeoProfileText,
  isUsablePersonName,
  looksLikeChinesePersonName,
  looksLikeHumanName,
  looksLikePersonNameList,
  normalizeCeoNames,
  normalizePersonName,
  normalizeProfileText,
  normalizeTeamRole,
  splitCompanyNames,
  splitPersonNames
};
