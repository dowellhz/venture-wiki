(function initWikiPeriodRowFormatters(global) {
  function sortRowsByPeriod(rows, field) {
    return [...(Array.isArray(rows) ? rows : [])].sort((a, b) => periodSortKey(a?.[field]) - periodSortKey(b?.[field]));
  }


  function periodSortKey(value) {
    const text = String(value || "");
    const year = Number(text.match(/(?:19|20)\d{2}/)?.[0] || 9999);
    const month = Number(text.match(/年\s*(\d{1,2})月/)?.[1] || periodMonthHint(text));
    const rank = periodRank(text);
    return year * 10000 + month * 100 + rank;
  }


  function periodMonthHint(text) {
    if (/一季度/.test(text)) return 3;
    if (/上半年/.test(text)) return 6;
    if (/前三季度|三季度/.test(text)) return 9;
    if (/全年|年度/.test(text)) return 12;
    return 0;
  }


  function periodRank(text) {
    if (/一季度/.test(text)) return 10;
    if (/上半年/.test(text)) return 20;
    if (/前三季度|三季度/.test(text)) return 30;
    if (/全年|年度/.test(text)) return 40;
    return 0;
  }


  global.WikiPeriodRowFormatters = {
    sortRowsByPeriod, periodSortKey, periodMonthHint, periodRank
  };
})(window);
