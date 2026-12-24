(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.WikiDateUtils = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  function nowIso() {
    return new Date().toISOString();
  }

  function parseLegacyShanghaiTimestamp(text) {
    const match = text.match(/^(\d{4})([/-])(\d{1,2})\2(\d{1,2})(?:[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2})(?:\.(\d{1,3}))?)?)?$/);
    if (!match) return Number.NaN;
    const [, year, separator, month, day, parsedHour, parsedMinute, parsedSecond, parsedMillisecond] = match;
    if (separator === "-" && parsedHour === undefined) return Number.NaN;
    const hour = parsedHour || "0";
    const minute = parsedMinute || "0";
    const second = parsedSecond || "0";
    const millisecond = parsedMillisecond || "0";
    return Date.parse(
      `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}T${hour.padStart(2, "0")}:${minute.padStart(2, "0")}:${second.padStart(2, "0")}.${millisecond.padEnd(3, "0")}+08:00`
    );
  }

  function parseTimestampMs(value) {
    if (!value) return 0;
    if (value instanceof Date) {
      const time = value.getTime();
      return Number.isFinite(time) ? time : 0;
    }
    if (typeof value === "number") return Number.isFinite(value) ? value : 0;
    const text = String(value || "").trim();
    if (!text) return 0;
    const legacyShanghaiTime = parseLegacyShanghaiTimestamp(text);
    if (Number.isFinite(legacyShanghaiTime)) return legacyShanghaiTime;
    const direct = Date.parse(text);
    if (Number.isFinite(direct)) return direct;
    const normalized = text
      .replace(/^(\d{4})\/(\d{1,2})\/(\d{1,2})/, (_match, year, month, day) => `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`)
      .replace(/\s+/, "T");
    const parsed = Date.parse(normalized);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  function normalizeTimestamp(value) {
    const time = parseTimestampMs(value);
    return time ? new Date(time).toISOString() : "";
  }

  function formatDisplayTimestamp(value, options = {}) {
    const time = parseTimestampMs(value);
    if (!time) return "";
    const date = new Date(time);
    const formatOptions = options.dateOnly
      ? { year: "numeric", month: "2-digit", day: "2-digit" }
      : { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false };
    return date.toLocaleString("zh-CN", formatOptions).replace(/\//g, "-");
  }

  function resolveEntryIngestedAt(entry, sources = []) {
    const candidates = [
      entry?.ingestedAt,
      entry?.createdAt,
      Array.isArray(entry?.versions) ? entry.versions.slice().reverse().find((item) => item?.at)?.at : "",
      ...sources.map((source) => source?.createdAt)
    ];
    return candidates.find((value) => parseTimestampMs(value)) || "";
  }

  return {
    nowIso,
    parseTimestampMs,
    normalizeTimestamp,
    formatDisplayTimestamp,
    resolveEntryIngestedAt
  };
});
