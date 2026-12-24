function buildPersonResearchPlan({
  person = {},
  personName = "",
  company = {},
  companyName = "",
  companyAliases = [],
  role = ""
} = {}) {
  const subject = String(personName || person.title || "").trim();
  const personNames = buildPersonSearchNames(person, subject);
  const primaryCompany = String(companyName || company.title || "").trim();
  const companies = uniqueValues([
    primaryCompany,
    ...(Array.isArray(companyAliases) ? companyAliases : []),
    ...(person.personProfile?.currentCompanies || [])
  ]).filter(Boolean);
  const currentTitle = String(role || person.personProfile?.currentTitle || "CEO").trim();
  const existingFacts = Array.isArray(person.personFacts) ? person.personFacts : [];
  const groups = [
    buildGroup({
      key: "identity",
      label: "身份",
      fields: ["name", "currentTitle", "currentCompany", "publicLinks"],
      status: subject && companies.length ? "sufficient" : "missing",
      requiredEvidence: ["internal", "official", "career_profile"],
      queries: [
        ...buildPersonOnlyQueries(personNames, [currentTitle, "个人主页", "profile"]),
        ...buildContextQueries(personNames, companies, [currentTitle, "管理团队", "官网"])
      ]
    }),
    buildGroup({
      key: "profile",
      label: "人物简介",
      fields: ["summary", "background", "achievements"],
      status: hasAcceptedFact(existingFacts, "profile") ? "sufficient" : "weak",
      requiredEvidence: ["official", "media", "career_profile"],
      queries: [
        ...buildPersonOnlyQueries(personNames, ["简介", "履历", "bio", "profile", "采访"]),
        ...buildContextQueries(personNames, companies, ["简介", "创始人", "采访"])
      ]
    }),
    buildGroup({
      key: "work_experience",
      label: "工作经历",
      fields: ["organization", "role", "startDate", "endDate", "isCurrent"],
      status: hasAcceptedFact(existingFacts, "work_experience") ? "sufficient" : "missing",
      requiredEvidence: ["career_profile", "official", "media"],
      queries: [
        ...buildPersonOnlyQueries(personNames, ["履历", "工作经历", "曾任", "career"]),
        ...buildContextQueries(personNames, companies, ["履历", "曾任"])
      ]
    }),
    buildGroup({
      key: "education",
      label: "教育经历",
      fields: ["school", "degree", "field", "startDate", "endDate"],
      status: hasAcceptedFact(existingFacts, "education") ? "sufficient" : "missing",
      requiredEvidence: ["career_profile", "official", "academic"],
      queries: [
        ...buildPersonOnlyQueries(personNames, ["教育经历", "毕业", "博士", "硕士", "education"]),
        ...buildContextQueries(personNames, companies, ["教育经历", "毕业"])
      ]
    }),
    buildGroup({
      key: "news",
      label: "相关新闻",
      fields: ["title", "sourceName", "publishedAt", "url", "summary"],
      status: hasAcceptedFact(existingFacts, "news") ? "sufficient" : "weak",
      requiredEvidence: ["media", "official"],
      queries: [
        ...buildPersonOnlyQueries(personNames, ["采访", "任命", "融资"]),
        ...buildContextQueries(personNames, companies, ["采访", "任命", "融资"])
      ]
    }),
    buildGroup({
      key: "opinion",
      label: "发表观点",
      fields: ["claim", "topicTags", "sourceName", "publishedAt", "url"],
      status: hasAcceptedFact(existingFacts, "opinion") ? "sufficient" : "weak",
      requiredEvidence: ["media", "social"],
      queries: [
        ...buildPersonOnlyQueries(personNames, ["演讲", "观点", "访谈"]),
        ...buildContextQueries(personNames, companies, ["演讲", "观点", "访谈"])
      ]
    })
  ];
  const gaps = groups
    .filter((group) => group.status !== "sufficient")
    .map((group) => ({
      key: group.key,
      label: group.label,
      status: group.status,
      reason: `${group.label}缺少可发布的结构化事实`,
      queries: group.queries
    }));
  return {
    engine: "person_deep_research",
    version: 1,
    personName: subject,
    companyName: primaryCompany || companies[0] || "",
    role: currentTitle,
    knownContext: {
      companies,
      aliases: personNames.filter((name) => name !== subject),
      currentTitle,
      existingFactTypes: uniqueValues(existingFacts.filter((fact) => fact.status === "accepted").map((fact) => fact.factType))
    },
    groups,
    gaps,
    queries: uniqueValues(groups.flatMap((group) => group.queries)).slice(0, 24)
  };
}

function buildGroup({ key, label, fields = [], status = "missing", requiredEvidence = [], queries = [] } = {}) {
  return { key, label, fields, status, requiredEvidence, queries };
}

function buildContextQueries(personNames = "", companies = [], suffixes = []) {
  const names = Array.isArray(personNames) ? personNames : [personNames];
  const cleanNames = uniqueValues(names);
  if (!cleanNames.length) return [];
  const queries = [];
  for (const company of companies.slice(0, 4)) {
    if (!company) continue;
    for (const name of cleanNames) {
      for (const suffix of suffixes) {
        queries.push(`"${name}" "${company}" ${suffix}`.trim());
      }
    }
  }
  return uniqueValues(queries);
}

function buildPersonOnlyQueries(personNames = "", suffixes = []) {
  const names = Array.isArray(personNames) ? personNames : [personNames];
  const cleanNames = uniqueValues(names);
  if (!cleanNames.length) return [];
  const queries = [];
  for (const name of cleanNames) {
    for (const suffix of suffixes) {
      queries.push(`"${name}" ${suffix}`.trim());
    }
  }
  return uniqueValues(queries);
}

function buildPersonSearchNames(person = {}, subject = "") {
  const aliases = [
    subject,
    person.personProfile?.englishName,
    ...(Array.isArray(person.personProfile?.aliases) ? person.personProfile.aliases : []),
    ...(Array.isArray(person.aliases) ? person.aliases : []),
    ...inferEnglishNameAliases(subject),
    ...knownPersonEnglishAliases(subject)
  ];
  return uniqueValues(aliases);
}

function knownPersonEnglishAliases(name = "") {
  return ({
    孙天祥: ["Tianxiang Sun"]
  })[String(name || "").trim()] || [];
}

function inferEnglishNameAliases(name = "") {
  const text = String(name || "").trim();
  if (!/^[\u4e00-\u9fff]{2,4}$/.test(text)) return [];
  const chars = Array.from(text);
  const pinyin = chars.map((char) => CJK_PINYIN[char] || "").filter(Boolean);
  if (pinyin.length !== chars.length) return [];
  const surname = titleCase(pinyin[0]);
  const given = titleCase(pinyin.slice(1).join(""));
  return given ? [`${given} ${surname}`] : [];
}

function titleCase(value = "") {
  const text = String(value || "").trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1).toLowerCase() : "";
}

const CJK_PINYIN = {
  孙: "sun",
  天: "tian",
  祥: "xiang",
  胥: "xu",
  昕: "xin",
  张: "zhang",
  立: "li",
  华: "hua",
  李: "li",
  王: "wang",
  刘: "liu",
  陈: "chen",
  杨: "yang",
  赵: "zhao",
  黄: "huang",
  周: "zhou",
  吴: "wu",
  徐: "xu",
  林: "lin",
  郭: "guo",
  马: "ma",
  朱: "zhu",
  胡: "hu",
  何: "he",
  高: "gao",
  罗: "luo",
  郑: "zheng",
  梁: "liang",
  谢: "xie",
  宋: "song",
  唐: "tang",
  许: "xu",
  韩: "han",
  冯: "feng",
  邓: "deng",
  曹: "cao",
  彭: "peng",
  曾: "zeng",
  肖: "xiao",
  田: "tian",
  董: "dong",
  袁: "yuan",
  潘: "pan",
  于: "yu",
  蒋: "jiang",
  蔡: "cai",
  余: "yu",
  杜: "du",
  叶: "ye",
  程: "cheng",
  魏: "wei",
  苏: "su",
  吕: "lv",
  丁: "ding",
  任: "ren",
  姚: "yao",
  沈: "shen",
  钟: "zhong",
  姜: "jiang",
  崔: "cui",
  谭: "tan",
  陆: "lu",
  汪: "wang",
  范: "fan",
  金: "jin",
  石: "shi",
  廖: "liao",
  贾: "jia",
  夏: "xia",
  韦: "wei",
  付: "fu",
  方: "fang",
  白: "bai",
  邹: "zou",
  孟: "meng",
  熊: "xiong",
  秦: "qin",
  邱: "qiu",
  江: "jiang",
  尹: "yin",
  薛: "xue",
  闫: "yan",
  段: "duan",
  雷: "lei",
  侯: "hou",
  龙: "long",
  史: "shi",
  陶: "tao",
  黎: "li",
  贺: "he",
  顾: "gu",
  毛: "mao",
  郝: "hao",
  龚: "gong",
  邵: "shao",
  万: "wan",
  钱: "qian",
  严: "yan",
  覃: "qin",
  武: "wu",
  戴: "dai",
  莫: "mo",
  孔: "kong",
  向: "xiang",
  汤: "tang",
  常: "chang",
  温: "wen",
  康: "kang",
  施: "shi",
  文: "wen",
  牛: "niu",
  樊: "fan",
  葛: "ge",
  邢: "xing",
  安: "an",
  齐: "qi",
  易: "yi",
  乔: "qiao",
  伍: "wu",
  庞: "pang",
  颜: "yan",
  倪: "ni",
  庄: "zhuang",
  聂: "nie",
  章: "zhang",
  鲁: "lu",
  岳: "yue",
  翟: "zhai",
  申: "shen",
  殷: "yin",
  欧: "ou",
  耿: "geng",
  关: "guan",
  兰: "lan",
  焦: "jiao",
  俞: "yu",
  左: "zuo",
  柳: "liu",
  甘: "gan",
  祝: "zhu",
  包: "bao",
  宁: "ning",
  尚: "shang",
  符: "fu",
  舒: "shu",
  阮: "ruan",
  柯: "ke",
  纪: "ji",
  梅: "mei",
  童: "tong",
  凌: "ling",
  毕: "bi",
  单: "shan",
  季: "ji",
  裴: "pei",
  霍: "huo",
  涂: "tu",
  成: "cheng",
  苗: "miao",
  谷: "gu",
  盛: "sheng",
  曲: "qu",
  翁: "weng",
  冉: "ran",
  骆: "luo",
  蓝: "lan",
  路: "lu",
  游: "you",
  辛: "xin",
  靳: "jin",
  欧阳: "ouyang"
};

function hasAcceptedFact(facts = [], factType = "") {
  return (facts || []).some((fact) => fact?.factType === factType && fact.status === "accepted");
}

function uniqueValues(values = []) {
  return Array.from(new Set(values.map((item) => String(item || "").trim()).filter(Boolean)));
}

module.exports = {
  buildPersonResearchPlan,
  buildContextQueries,
  buildPersonOnlyQueries,
  buildPersonSearchNames,
  inferEnglishNameAliases
};
