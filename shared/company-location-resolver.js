"use strict";

const CHINA_LOCATION_PATTERN = /中国|中國|北京市?|上海市?|天津市?|重庆市?|重慶市?|河北省?|山西省?|辽宁省?|遼寧省?|吉林省?|黑龙江省?|黑龍江省?|江苏省?|江蘇省?|浙江省?|安徽省?|福建省?|江西省?|山东省?|山東省?|河南省?|湖北省?|湖南省?|广东省?|廣東省?|海南省?|四川省?|贵州省?|貴州省?|云南省?|雲南省?|陕西省?|陝西省?|甘肃省?|甘肅省?|青海省?|内蒙古|廣西|广西|西藏|宁夏|寧夏|新疆|深圳|杭州|广州|廣州|苏州|蘇州|南京|成都|武汉|武漢|宁波|寧波|合肥|西安|长沙|長沙|厦门|廈門|青岛|青島|珠海|东莞|東莞|无锡|無錫|常州|佛山|嘉兴|嘉興|绍兴|紹興|海口|泉州|福州|徐州|湖州|连云港|連雲港|香港|澳门|澳門|Beijing|Shanghai|Shenzhen|Hangzhou|Guangzhou|Suzhou|Nanjing|Chengdu|Wuhan|Ningbo|Chongqing|Tianjin|Hefei|Xi'an|Xian|Changsha|Xiamen|Qingdao|Hong Kong/iu;

const OVERSEAS_LOCATIONS = [
  ["US", "美国", /美国|美國|United States|U\.S\.|USA|California|Massachusetts|New York|Texas|Washington|Delaware|New Jersey|Ohio|Silicon Valley|硅谷|San Francisco|旧金山|舊金山|Los Angeles|洛杉矶|洛杉磯|Cambridge|Boston|Pittsburgh|Austin|Seattle|Palo Alto|Mountain View|Menlo Park|Campbell|Kent|Bellevue|Indio|Dayton|Mount Laurel/iu],
  ["SG", "新加坡", /新加坡|Singapore/iu],
  ["GB", "英国", /英国|英國|United Kingdom|\bUK\b|London|伦敦|倫敦/iu],
  ["DE", "德国", /德国|德國|Germany|Berlin|Munich|Straubing/iu],
  ["FR", "法国", /法国|法國|France|Paris|巴黎/iu],
  ["CA", "加拿大", /加拿大|Canada|Toronto|Vancouver|Montreal|蒙特利尔|蒙特利爾/iu],
  ["CO", "哥伦比亚", /哥伦比亚|哥倫比亞|Colombia|Bogot[aá]/iu],
  ["CZ", "捷克", /捷克|Czech Republic|Czechia|Prague|布拉格/iu],
  ["UY", "乌拉圭", /乌拉圭|烏拉圭|Uruguay|Montevideo/iu],
  ["IN", "印度", /印度|India|Bangalore|Bengaluru|Mumbai|Delhi/iu],
  ["JP", "日本", /日本|Japan|Tokyo|东京|東京/iu],
  ["KR", "韩国", /韩国|韓國|Korea|Seoul|首尔|首爾/iu],
  ["CH", "瑞士", /瑞士|Switzerland|Zurich|Illnau/iu],
  ["NL", "荷兰", /荷兰|荷蘭|Netherlands|Amsterdam/iu],
  ["IL", "以色列", /以色列|Israel|Tel Aviv/iu],
  ["AE", "阿联酋", /阿联酋|阿聯酋|UAE|迪拜|Dubai|Abu Dhabi/iu],
  ["PA", "巴拿马", /巴拿马|巴拿馬|Panama/iu],
  ["KY", "开曼", /开曼|開曼|Cayman/iu],
  ["VG", "英属维尔京群岛", /英属维尔京|英屬維爾京|BVI|British Virgin Islands/iu],
  ["AU", "澳大利亚", /澳大利亚|澳大利亞|Australia|Sydney|Melbourne/iu],
  ["SE", "瑞典", /瑞典|Sweden|Stockholm/iu],
  ["FI", "芬兰", /芬兰|芬蘭|Finland|Helsinki/iu],
  ["DK", "丹麦", /丹麦|丹麥|Denmark|Copenhagen/iu],
  ["NO", "挪威", /挪威|Norway|Oslo/iu],
  ["ES", "西班牙", /西班牙|Spain|Madrid|Barcelona/iu],
  ["IT", "意大利", /意大利|Italy|Milan|Rome/iu],
  ["BR", "巴西", /巴西|Brazil|São Paulo|Sao Paulo/iu],
  ["MX", "墨西哥", /墨西哥|Mexico|Mexico City/iu]
];

const EMPTY_LOCATION_PATTERN = /^(?:未知|未披露|未提供|待补|暂无|不详|unknown|n\/a|none|-)+$/iu;

function resolveCompanyLocation(value = "") {
  const text = cleanText(value);
  if (!text || EMPTY_LOCATION_PATTERN.test(text)) return null;
  const china = text.match(CHINA_LOCATION_PATTERN);
  if (china) return location("CN", "中国", china[0]);
  for (const [countryCode, countryName, pattern] of OVERSEAS_LOCATIONS) {
    const match = text.match(pattern);
    if (match) return location(countryCode, countryName, match[0]);
  }
  if (/[A-Za-z]{2,}/u.test(text)) {
    return location("OTHER", "海外（国家待确认）", text.slice(0, 120), "medium");
  }
  return null;
}

function location(countryCode, countryName, evidence, confidence = "high") {
  return { countryCode, countryName, evidence, confidence };
}

function cleanText(value = "") {
  return String(value || "").replace(/\s+/g, " ").trim();
}

module.exports = {
  CHINA_LOCATION_PATTERN,
  OVERSEAS_LOCATIONS,
  resolveCompanyLocation
};
