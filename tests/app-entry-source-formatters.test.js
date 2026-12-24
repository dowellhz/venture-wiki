const test = require("node:test");
const assert = require("node:assert/strict");

const sourceFormattersApi = require("../frontend/app-entry-source-formatters.js");

test("app entry source formatters label source rows", () => {
  const formatters = sourceFormattersApi.create();

  assert.equal(formatters.entrySourceTypeLabel({ ref: { typeLabel: "公告" }, source: { type: "网页" } }), "公告");
  assert.equal(formatters.entrySourceTypeLabel({ source: { channel: "上传" } }), "上传");
  assert.equal(formatters.entrySourceTypeLabel({}), "其他");
});

test("app entry source formatters shorten citation urls", () => {
  const formatters = sourceFormattersApi.create();

  assert.equal(formatters.shortenCitationUrl("https://example.com/a"), "https://example.com/a");
  const short = formatters.shortenCitationUrl("https://example.com/reports/medical/weekly/report.html?query=long-value#section", 36);
  assert.equal(short.split("/")[0], "example.com");
  assert.match(short, /\.\.\./);
  assert.ok(short.length <= 36);
  assert.match(formatters.shortenCitationUrl("not a url with a very long body value", 24), /\.\.\./);
});

test("app entry source formatters build browser file download urls", () => {
  const formatters = sourceFormattersApi.create({
    formatDisplayTimestamp: (value) => value ? `time:${value}` : ""
  });

  assert.equal(formatters.formatSourceTimestamp("2026-07-06"), "time:2026-07-06");
  assert.equal(
    formatters.browserFileDownloadUrl({ uploadedFile: { type: "text/markdown", text: "# 标题" } }),
    "data:text%2Fmarkdown;charset=utf-8,%23%20%E6%A0%87%E9%A2%98"
  );
  assert.equal(
    formatters.browserFileDownloadUrl({ parsedText: "plain" }),
    "data:text%2Fplain;charset=utf-8,plain"
  );
});
