(function initWikiEntryContentChartModel(global) {
  const MAX_CATEGORIES = 8;
  const MAX_SERIES = 3;
  const MAX_CHARTS = 4;

  function buildSectionCharts(title = "", formatted = null) {
    if (!formatted || typeof formatted !== "object") return [];
    if (formatted.kind === "financialData") return buildFinancialCharts(formatted).slice(0, MAX_CHARTS);
    if (formatted.kind === "financingData" && /^(融资历史|投资历史)$/.test(String(title || "").trim())) {
      return buildFinancingCharts(formatted).slice(0, MAX_CHARTS);
    }
    return [];
  }

  function buildFinancialCharts(formatted = {}) {
    return (Array.isArray(formatted.tables) ? formatted.tables : []).flatMap((table, tableIndex) => {
      const headers = cleanCells(table?.headers);
      const rows = (Array.isArray(table?.rows) ? table.rows : [])
        .map((row) => normalizeRow(row, headers.length))
        .filter((row) => row.some(Boolean));
      if (headers.length < 2 || !rows.length) return [];
      const hint = parseUnitHint(table?.notes);
      const chartTitle = cleanText(table?.title) || "财务与经营数据";
      if (headers.slice(1).length >= 2 && headers.slice(1).every(isPeriodLabel)) {
        return chartsFromPeriodColumns(chartTitle, headers, rows, hint, tableIndex);
      }
      const periodRows = rows.filter((row) => isPeriodLabel(row[0]));
      if (periodRows.length >= 2 && periodRows.length >= Math.ceil(rows.length * 0.7)) {
        return chartsFromPeriodRows(chartTitle, headers, periodRows, hint, tableIndex);
      }
      return chartsFromCategories(chartTitle, headers, rows, hint, tableIndex);
    });
  }

  function chartsFromPeriodColumns(title, headers, rows, hint, tableIndex) {
    const categories = headers.slice(1).map(shortLabel);
    const candidates = rows.map((row) => buildSeries(row[0], row.slice(1), hint)).filter(Boolean);
    return groupSeriesIntoCharts({ title, kind: "line", categories, candidates, tableIndex });
  }

  function chartsFromPeriodRows(title, headers, rows, hint, tableIndex) {
    const categories = rows.map((row) => shortLabel(row[0]));
    const candidates = headers.slice(1).map((header, columnIndex) => (
      buildSeries(header, rows.map((row) => row[columnIndex + 1]), hint)
    )).filter(Boolean);
    return groupSeriesIntoCharts({ title, kind: "line", categories, candidates, tableIndex });
  }

  function chartsFromCategories(title, headers, rows, hint, tableIndex) {
    if (rows.length < 2 || rows.length > MAX_CATEGORIES || rows.some((row) => !row[0])) return [];
    const candidates = headers.slice(1).map((header, columnIndex) => (
      buildSeries(header, rows.map((row) => row[columnIndex + 1]), hint)
    )).filter(Boolean);
    return groupSeriesIntoCharts({
      title,
      kind: "bar",
      categories: rows.map((row) => shortLabel(row[0])),
      candidates,
      tableIndex
    });
  }

  function buildFinancingCharts(formatted = {}) {
    const events = Array.isArray(formatted.events) && formatted.events.length
      ? formatted.events
      : (Array.isArray(formatted.rounds) ? formatted.rounds : []);
    const candidates = events
      .filter((event) => !event?.type || ["financing_round", "ipo", "listing"].includes(event.type))
      .map((event) => {
        const date = cleanText(event?.date);
        const round = cleanText(event?.round);
        return {
          label: shortLabel([date || "日期未披露", round].filter(Boolean).join(" · ")),
          hasDate: Boolean(date), raw: cleanText(event?.amount), parsed: parseNumericCell(event?.amount)
        };
      })
      .filter((item) => item.parsed?.family === "currency");
    const byCurrency = groupBy(candidates, (item) => item.parsed.unitKey);
    return Array.from(byCurrency.values()).flatMap((items) => {
      if (items.length < 2) return [];
      const selected = items.slice(-MAX_CATEGORIES);
      const display = chooseDisplayUnit(selected.map((item) => item.parsed));
      return [{
        kind: "bar",
        title: selected.every((item) => item.hasDate) ? "融资金额趋势" : "融资金额对比",
        categories: selected.map((item) => item.label),
        unit: display.label,
        series: [{
          name: "融资金额",
          values: selected.map((item) => item.parsed.baseValue / display.divisor),
          rawValues: selected.map((item) => item.raw)
        }],
        sourceKind: "financingData"
      }];
    });
  }

  function buildSeries(name, rawValues, hint) {
    const parsedValues = rawValues.map((value) => parseNumericCell(value, hint));
    const usable = parsedValues.filter(Boolean);
    if (usable.length < 2) return null;
    const unitKeys = new Set(usable.map((value) => value.unitKey));
    if (unitKeys.size !== 1) return null;
    if (usable.length < Math.ceil(rawValues.length * 0.65)) return null;
    return {
      name: shortLabel(name),
      unitKey: usable[0].unitKey,
      family: usable[0].family,
      hint,
      baseValues: parsedValues.map((value) => value ? value.baseValue : null),
      rawValues: rawValues.map(cleanText)
    };
  }

  function groupSeriesIntoCharts({ title, kind, categories, candidates, tableIndex }) {
    const grouped = groupBy(candidates, (series) => series.unitKey);
    const charts = [];
    for (const seriesGroup of grouped.values()) {
      for (let offset = 0; offset < seriesGroup.length; offset += MAX_SERIES) {
        const series = seriesGroup.slice(offset, offset + MAX_SERIES);
        if (!series.length) continue;
        const display = chooseDisplayUnit(
          series.flatMap((item) => item.baseValues.filter(Number.isFinite).map((baseValue) => ({
            baseValue,
            family: item.family,
            unitKey: item.unitKey
          }))),
          series[0].hint
        );
        charts.push({
          kind,
          title: chartTitle(title, series, charts.length),
          categories: categories.slice(0, MAX_CATEGORIES),
          unit: display.label,
          series: series.map((item) => ({
            name: item.name,
            values: item.baseValues.slice(0, MAX_CATEGORIES).map((value) => (
              Number.isFinite(value) ? value / display.divisor : null
            )),
            rawValues: item.rawValues.slice(0, MAX_CATEGORIES)
          })),
          sourceKind: "financialData",
          sourceTableIndex: tableIndex
        });
      }
    }
    return charts;
  }

  function parseNumericCell(value, hint = null) {
    const raw = cleanText(value);
    if (!raw || /^(?:-|—|–|不适用|未披露|暂无|N\/?A)$/i.test(raw)) return null;
    if (/\d\s*(?:-|–|—|至|~|～)\s*\d/.test(raw)) return null;
    const matches = raw.match(/-?\d[\d,]*(?:\.\d+)?/g) || [];
    if (matches.length !== 1) return null;
    let number = Number(matches[0].replace(/,/g, ""));
    if (!Number.isFinite(number)) return null;
    if (/^\([^()]+\)$/.test(raw) && number > 0) number *= -1;
    const explicit = parseExplicitUnit(raw);
    const unit = explicit || hint || { family: "number", unitKey: "number", multiplier: 1, label: "" };
    return {
      family: unit.family,
      unitKey: unit.unitKey,
      baseValue: number * unit.multiplier,
      raw,
      explicit: Boolean(explicit)
    };
  }

  function parseExplicitUnit(raw) {
    if (/%|百分比/.test(raw)) return { family: "percent", unitKey: "percent", multiplier: 1, label: "%" };
    const currency = currencyCode(raw);
    if (!currency) return null;
    const multiplier = unitMultiplier(raw);
    return { family: "currency", unitKey: `currency:${currency}`, multiplier, label: currencyLabel(currency, multiplier) };
  }

  function parseUnitHint(notes) {
    const text = (Array.isArray(notes) ? notes : [notes]).map(cleanText).filter(Boolean).join(" ");
    if (!text) return null;
    if (/%|百分比/.test(text)) return { family: "percent", unitKey: "percent", multiplier: 1, label: "%" };
    const currency = currencyCode(text);
    if (currency) {
      const multiplier = unitMultiplier(text);
      return { family: "currency", unitKey: `currency:${currency}`, multiplier, label: currencyLabel(currency, multiplier) };
    }
    const multiplier = unitMultiplier(text);
    if (multiplier !== 1) return { family: "number", unitKey: "number", multiplier, label: genericUnitLabel(multiplier) };
    return null;
  }

  function chooseDisplayUnit(values, hint = null) {
    const first = values[0] || {};
    if (first.family === "percent") return { divisor: 1, label: "%" };
    const maximum = Math.max(...values.map((value) => Math.abs(value.baseValue || 0)));
    if (first.family === "currency") {
      const currency = String(first.unitKey || "").split(":")[1] || "";
      const divisor = preferredDivisor(maximum, currency);
      return { divisor, label: currencyLabel(currency, divisor) };
    }
    if (hint?.family === "number" && hint.multiplier > 1) {
      return { divisor: hint.multiplier, label: hint.label || genericUnitLabel(hint.multiplier) };
    }
    const divisor = maximum >= 100000000 ? 100000000 : (maximum >= 10000 ? 10000 : 1);
    return { divisor, label: genericUnitLabel(divisor) };
  }

  function currencyCode(text) {
    const value = String(text || "");
    if (/港元|港币|HKD|HK\$/i.test(value)) return "HKD";
    if (/美元|美金|USD|US\$|\$/i.test(value)) return "USD";
    if (/欧元|EUR|€/i.test(value)) return "EUR";
    if (/英镑|GBP|£/i.test(value)) return "GBP";
    if (/人民币|RMB|CNY|亿元|万元|千元|百万元|元(?:$|[^a-z])/i.test(value)) return "CNY";
    return "";
  }

  function unitMultiplier(text) {
    const value = String(text || "");
    if (/十亿|billion|\d\s*B\b/i.test(value)) return 1000000000;
    if (/亿元/.test(value)) return 100000000;
    if (/百万|million|\d\s*M\b/i.test(value)) return 1000000;
    if (/万元/.test(value)) return 10000;
    if (/千元|thousand|\d\s*K\b/i.test(value)) return 1000;
    return 1;
  }

  function preferredDivisor(maximum, currency) {
    if (currency === "CNY" || currency === "HKD") {
      if (maximum >= 100000000) return 100000000;
      if (maximum >= 10000) return 10000;
      return 1;
    }
    if (maximum >= 1000000000) return 1000000000;
    if (maximum >= 1000000) return 1000000;
    if (maximum >= 1000) return 1000;
    return 1;
  }

  function currencyLabel(currency, divisor) {
    const base = { CNY: "人民币", USD: "美元", HKD: "港元", EUR: "欧元", GBP: "英镑" }[currency] || currency;
    if (currency === "CNY" || currency === "HKD") {
      if (divisor === 100000000) return `亿${base}`;
      if (divisor === 10000) return `万${base}`;
    }
    if (divisor === 1000000000) return `十亿${base}`;
    if (divisor === 1000000) return `百万${base}`;
    if (divisor === 1000) return `千${base}`;
    return base;
  }

  function genericUnitLabel(divisor) {
    if (divisor === 100000000) return "亿";
    if (divisor === 10000) return "万";
    if (divisor === 1000) return "千";
    return "";
  }

  function chartTitle(title, series, chartIndex) {
    const base = cleanText(title) || "数据趋势";
    if (series.length === 1 && series[0].name && !base.includes(series[0].name)) return `${base} · ${series[0].name}`;
    return chartIndex ? `${base}（分组 ${chartIndex + 1}）` : base;
  }

  function isPeriodLabel(value) {
    return /(?:19|20)\d{2}|Q[1-4]|[一二三四]季度|上半年|下半年|前\d+个月|H[12]|FY\d{2}/i.test(cleanText(value));
  }

  function groupBy(items, keyOf) {
    const groups = new Map();
    for (const item of items || []) {
      const key = keyOf(item);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(item);
    }
    return groups;
  }

  function normalizeRow(row, width) {
    return Array.from({ length: width }, (_, index) => cleanText(Array.isArray(row) ? row[index] : ""));
  }

  function cleanCells(values) {
    return (Array.isArray(values) ? values : []).map(cleanText);
  }

  function cleanText(value) {
    return String(value == null ? "" : value).replace(/[*_`]/g, "").replace(/\s+/g, " ").trim();
  }

  function shortLabel(value) {
    const text = cleanText(value);
    return text.length > 24 ? `${text.slice(0, 23)}…` : text;
  }

  const api = { buildSectionCharts, parseNumericCell, parseUnitHint };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiEntryContentChartModel = api;
})(typeof window !== "undefined" ? window : globalThis);
