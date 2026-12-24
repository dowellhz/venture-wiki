function buildQaLocalSearchQueries(question, options = {}) {
  const text = String(question || "").replace(/\s+/g, " ").trim();
  const directLookup = String(options.directLookup || "").trim();
  const queries = [];
  pushQuery(queries, directLookup);
  for (const candidate of extractQuestionSubjectCandidates(text)) pushQuery(queries, candidate);
  pushQuery(queries, text);
  return queries.slice(0, 4);
}

function extractQuestionSubjectCandidates(text) {
  const value = String(text || "").trim();
  if (!value) return [];
  const cleaned = value
    .replace(/^(?:请问|请|帮我|麻烦|查询|查一下|问一下|我想了解|想了解|看看|看一下|看下)\s*/, "")
    .replace(/[?？。！!]+$/g, "")
    .trim();
  const candidates = [];
  const beforeTopic = cleaned.match(/^(.{2,60}?)(?:的)?(?:融资|股东|客户|CEO|首席执行官|创始人|营收|收入|估值|风险|竞品|产品|业务|商业模式|核心业务|公司介绍|介绍|情况|进展|官网|地址|团队)(?:情况|信息|资料|有哪些|如何|怎么样|是什么|是谁|吗|呢)?/i);
  if (beforeTopic?.[1]) candidates.push(beforeTopic[1]);
  const beforeParticle = cleaned.split(/[的，,]/)[0];
  if (beforeParticle && beforeParticle !== cleaned) candidates.push(beforeParticle);
  const stripped = cleaned
    .replace(/(?:的)?(?:情况|信息|资料|介绍|详情|如何|怎么样|是什么|是谁|有哪些|多少|吗|呢)$/i, "")
    .trim();
  candidates.push(stripped);
  return candidates.map(normalizeLocalSearchQuery).filter(Boolean);
}

function normalizeLocalSearchQuery(value) {
  const text = String(value || "")
    .replace(/^(?:公司|企业)\s*[:：]\s*/, "")
    .replace(/^(?:关于|有关)\s*/, "")
    .replace(/(?:有哪些|哪些|有多少|多少)$/g, "")
    .trim();
  if (text.length < 2 || text.length > 80) return "";
  if (/^(?:融资|股东|客户|CEO|创始人|营收|收入|估值|风险|竞品|产品|业务|商业模式|核心业务|公司介绍|介绍|情况|信息|资料)$/.test(text)) return "";
  return text;
}

function pushQuery(queries, value) {
  const query = normalizeLocalSearchQuery(value);
  if (!query || queries.includes(query)) return;
  queries.push(query);
}

module.exports = {
  buildQaLocalSearchQueries,
  extractQuestionSubjectCandidates
};
