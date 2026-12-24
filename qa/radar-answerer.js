function resolveFinancingRadarQuestion(state, question) {
  if (!looksLikeFinancingRadarQuestion(question)) return null;
  const candidates = Array.isArray(state?.financingRadar?.candidates) ? state.financingRadar.candidates : [];
  const ranked = candidates
    .filter((item) => String(item?.companyName || "").trim())
    .sort((a, b) => compareFinancingRadarCandidate(b, a))
    .slice(0, 8);
  if (!ranked.length) {
    return {
      contexts: [],
      result: {
        ok: true,
        engine: "financing-radar",
        answer: "融资雷达目前没有最近扫描到的融资候选公司。",
        citations: []
      }
    };
  }
  const latestDate = ranked.map((item) => String(item.financingDate || "").trim()).filter(Boolean).sort().at(-1) || "未披露";
  const lines = ranked.map((item, index) => {
    const headline = [
      `${index + 1}. ${cleanRadarCell(item.companyName)}`,
      cleanRadarCell(item.financingDate),
      cleanRadarCell(item.round),
      cleanRadarCell(item.amount)
    ].filter(Boolean).join("｜");
    const investors = cleanRadarCell(item.investors);
    const industry = cleanRadarCell(item.industry);
    const summary = cleanRadarCell(item.summary);
    const status = cleanRadarCell(item.status || item.autoIngestStatus);
    return [
      headline,
      industry ? `行业：${industry}` : "",
      investors ? `投资方：${investors}` : "",
      summary ? `简介：${summary}` : "",
      status ? `状态：${status}` : ""
    ].filter(Boolean).join("\n");
  });
  const contexts = ranked.map((item, index) => ({
    id: item.id || `financing-radar-${index + 1}`,
    entryTitle: item.companyName,
    sourceId: item.id || "",
    sourceTitle: item.sourceUrl || "融资雷达候选",
    retrievalMethod: "financingRadar",
    sourceType: "radar",
    text: [
      item.companyName,
      item.financingDate,
      item.round,
      item.amount,
      item.investors,
      item.industry,
      item.summary,
      item.status
    ].filter(Boolean).join("\n"),
    score: 100 - index
  }));
  return {
    contexts,
    result: {
      ok: true,
      engine: "financing-radar",
      answer: [
        `融资雷达最近扫描到的最新融资日期是 ${latestDate}。`,
        "",
        ...lines.map((line, index) => `${line} [C${index + 1}]`)
      ].join("\n"),
      citations: ranked.map((item, index) => ({
        id: `C${index + 1}`,
        title: item.companyName,
        sourceId: item.id || "",
        sourceTitle: item.sourceUrl || "融资雷达候选"
      }))
    }
  };
}

function looksLikeFinancingRadarQuestion(question) {
  const text = String(question || "").trim();
  if (!text) return false;
  const asksLatest = /最新|最近|近[一二三四五六七八九十\d]+(?:天|日|周|月)|刚扫|扫描|雷达|新融资|融资动态|融资事件/.test(text);
  const asksFinancing = /融资|投融资|投资事件|创业公司|新公司|公司/.test(text);
  return asksLatest && asksFinancing;
}

function compareFinancingRadarCandidate(a, b) {
  const left = [
    String(a?.financingDate || ""),
    String(a?.discoveredAt || ""),
    String(a?.autoIngestAt || "")
  ].join("|");
  const right = [
    String(b?.financingDate || ""),
    String(b?.discoveredAt || ""),
    String(b?.autoIngestAt || "")
  ].join("|");
  return left.localeCompare(right);
}

function cleanRadarCell(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

module.exports = {
  resolveFinancingRadarQuestion,
  looksLikeFinancingRadarQuestion,
  compareFinancingRadarCandidate,
  cleanRadarCell
};
