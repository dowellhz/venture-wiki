"use strict";

function normalizeFundingDate(value = "") {
  const text = String(value || "").trim();
  if (!text) return emptyDate();
  const isoDay = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/);
  if (isoDay) return buildDate(isoDay[1], isoDay[2], isoDay[3], "day");
  const isoMonth = text.match(/^(\d{4})[-/.](\d{1,2})$/);
  if (isoMonth) return buildDate(isoMonth[1], isoMonth[2], "", "month");
  const year = text.match(/^(\d{4})(?:年)?$/);
  if (year) return buildDate(year[1], "", "", "year");
  const chinese = text.match(/^(\d{4})年\s*(?:(\d{1,2})月)?\s*(?:(\d{1,2})日)?$/);
  if (chinese) return buildDate(chinese[1], chinese[2], chinese[3], chinese[3] ? "day" : chinese[2] ? "month" : "year");
  const period = text.match(/^(\d{4})年\s*(初|中|末)$/);
  if (period) {
    const month = period[2] === "初" ? "01" : period[2] === "中" ? "06" : "12";
    return { ...buildDate(period[1], month, "", "period"), qualifier: period[2] };
  }
  const english = normalizeEnglishDate(text);
  if (english) return english;
  return { value: text, precision: "unknown", qualifier: "", sortKey: "" };
}

function compareFundingDates(left = "", right = "") {
  const a = normalizeFundingDate(left).sortKey;
  const b = normalizeFundingDate(right).sortKey;
  if (a && b) return a.localeCompare(b);
  if (a) return 1;
  if (b) return -1;
  return String(left || "").localeCompare(String(right || ""));
}

function normalizeEnglishDate(text) {
  const months = {
    january: 1,
    jan: 1,
    february: 2,
    feb: 2,
    march: 3,
    mar: 3,
    april: 4,
    apr: 4,
    may: 5,
    june: 6,
    jun: 6,
    july: 7,
    jul: 7,
    august: 8,
    aug: 8,
    september: 9,
    sep: 9,
    sept: 9,
    october: 10,
    oct: 10,
    november: 11,
    nov: 11,
    december: 12,
    dec: 12
  };
  const monthPattern = Object.keys(months).join("|");
  let match = text.match(new RegExp(`^(${monthPattern})\\s+(\\d{1,2}),?\\s+(\\d{4})$`, "i"));
  if (match) return buildDate(match[3], months[match[1].toLowerCase()], match[2], "day");
  match = text.match(new RegExp(`^(\\d{1,2})\\s+(${monthPattern})\\s+(\\d{4})$`, "i"));
  if (match) return buildDate(match[3], months[match[2].toLowerCase()], match[1], "day");
  match = text.match(new RegExp(`^(${monthPattern})\\s+(\\d{4})$`, "i"));
  return match ? buildDate(match[2], months[match[1].toLowerCase()], "", "month") : null;
}

function buildDate(year, month, day, precision) {
  const normalizedYear = String(year || "");
  const normalizedMonth = month ? String(Number(month)).padStart(2, "0") : "";
  const normalizedDay = day ? String(Number(day)).padStart(2, "0") : "";
  if (!validDateParts(normalizedYear, normalizedMonth, normalizedDay)) {
    return {
      value: [year, month, day].filter(Boolean).join("-"),
      precision: "unknown",
      qualifier: "",
      sortKey: ""
    };
  }
  return {
    value: [normalizedYear, normalizedMonth, normalizedDay].filter(Boolean).join("-"),
    precision,
    qualifier: "",
    sortKey: `${normalizedYear}-${normalizedMonth || "01"}-${normalizedDay || "01"}`
  };
}

function validDateParts(year, month, day) {
  if (!/^\d{4}$/.test(year)) return false;
  if (month && (Number(month) < 1 || Number(month) > 12)) return false;
  if (day && (Number(day) < 1 || Number(day) > 31)) return false;
  if (!month || !day) return true;
  const date = new Date(`${year}-${month}-${day}T00:00:00Z`);
  return !Number.isNaN(date.getTime())
    && date.getUTCFullYear() === Number(year)
    && date.getUTCMonth() + 1 === Number(month)
    && date.getUTCDate() === Number(day);
}

function emptyDate() {
  return { value: "", precision: "", qualifier: "", sortKey: "" };
}

module.exports = {
  compareFundingDates,
  normalizeFundingDate
};
