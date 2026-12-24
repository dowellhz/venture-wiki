const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

function loadAdapter() {
  const context = { window: {} };
  vm.runInNewContext(fs.readFileSync("entry/entry-formatting-adapter.js", "utf8"), context);
  return context.window.WikiEntryFormatting;
}

test("entry formatting adapter falls back to structured financing rounds", () => {
  const adapter = loadAdapter();
  const html = adapter.formatEntrySection({
    title: "融资历史",
    body: "当前来源未找到相关可确认信息。",
    entry: {
      companyIntroData: {
        financing: {
          rounds: [
            { date: "2021年1月", round: "De-VIE轮", investors: "示例创投成长基金等", amount: "7.4亿人民币", valuation: "27.5亿人民币" }
          ]
        }
      }
    },
    formatters: {
      formatFinancingHistoryText: (text) => text,
      formatRichText: (text) => text,
      formatFinancialDataText: (text) => text
    }
  });

  assert.match(html, /2021年1月｜De-VIE轮｜金额：7\.4亿人民币｜投资方：示例创投成长基金等｜估值：27\.5亿人民币/);
});

test("entry formatting adapter renders operating progress table text as prose", () => {
  const adapter = loadAdapter();
  const html = adapter.formatEntrySection({
    title: "经营进展",
    body: "| 年份 | 营收 | 净利润 | 增幅 || 2023年 | 1.67亿元 | - | - || 2024年 | 1.72亿元 | - | - | 毛利率2024年63.69%。",
    formatters: {
      formatRichText: (text, options) => ({ text, options }),
      formatFinancingHistoryText: (text) => text,
      formatFinancialDataText: (text) => "<table>" + text + "</table>"
    }
  });

  assert.equal(html.options.preserveLineBreaks, true);
  assert.doesNotMatch(html.text, /\|/);
  assert.match(html.text, /2023年：营收1\.67亿元/);
  assert.match(html.text, /毛利率2024年63\.69%/);
});

test("entry formatting adapter requests bullet points for company enumerations", () => {
  const adapter = loadAdapter();
  const html = adapter.formatEntrySection({
    title: "产品与服务",
    body: "1. 科学检索模型。 2. 材料研究模型。",
    entry: { type: "公司" },
    formatters: {
      formatRichText: (text, options) => ({ text, options })
    }
  });

  assert.equal(html.options.preferBulletList, true);
});

test("entry formatting adapter preserves ordered lists outside company entries", () => {
  const adapter = loadAdapter();
  const html = adapter.formatEntrySection({
    title: "操作步骤",
    body: "1. 准备材料。 2. 提交申请。",
    entry: { type: "法律" },
    formatters: {
      formatRichText: (text, options) => ({ text, options })
    }
  });

  assert.equal(html.options.preferBulletList, false);
});

test("entry formatting adapter keeps financial data table formatter", () => {
  const adapter = loadAdapter();
  const html = adapter.formatEntrySection({
    title: "财务与经营数据",
    body: "| 年份 | 营收 |",
    formatters: {
      formatRichText: (text) => text,
      formatMarkdownDocument: (text) => "<markdown>" + text + "</markdown>",
      formatFinancingHistoryText: (text) => text,
      formatFinancialDataText: (text) => "<table>" + text + "</table>"
    }
  });

  assert.match(html, /^<table>/);
});

test("entry formatting adapter renders markdown financial tables through financial formatter", () => {
  const adapter = loadAdapter();
  const body = [
    "| 指标 | 2024年 |",
    "| --- | --- |",
    "| 收入 | 1亿元 |"
  ].join("\n");
  const html = adapter.formatEntrySection({
    title: "财务与经营数据",
    body,
    formatters: {
      formatRichText: (text) => text,
      formatMarkdownDocument: (text) => "<markdown>" + text + "</markdown>",
      formatFinancingHistoryText: (text) => text,
      formatFinancialDataText: (text) => "<table>" + text + "</table>"
    }
  });

  assert.match(html, /^<table>/);
  assert.doesNotMatch(html, /^<markdown>/);
});

test("entry formatting adapter prefers structured financial json", () => {
  const adapter = loadAdapter();
  const html = adapter.formatEntrySection({
    title: "财务与经营数据",
    body: "| 指标 | 2024年 |\n| --- | --- |\n| 收入 | 1亿元 |",
    entry: {
      formattedSections: {
        财务与经营数据: {
          kind: "financialData",
          tables: [{ title: "结构表", headers: ["指标", "2024年"], rows: [["收入", "2亿元"]] }]
        }
      }
    },
    formatters: {
      formatRichText: (text) => text,
      formatMarkdownDocument: (text) => "<markdown>" + text + "</markdown>",
      formatFinancingHistoryText: (text) => text,
      formatFinancialDataText: (text) => "<table>" + text + "</table>",
      formatFinancialDataStructure: (structure) => `<json>${structure.tables[0].rows[0][1]}</json>`
    }
  });

  assert.equal(html, "<json>2亿元</json>");
});

test("entry formatting adapter places derived charts before the authoritative table", () => {
  const adapter = loadAdapter();
  const html = adapter.formatEntrySection({
    title: "财务与经营数据",
    body: "旧正文",
    entry: {
      formattedSections: {
        财务与经营数据: {
          kind: "financialData",
          tables: [{ headers: ["指标", "2023年", "2024年"], rows: [["收入", "1亿元", "2亿元"]] }]
        }
      }
    },
    formatters: {
      formatFinancialDataStructure: () => "<table>权威数据</table>",
      formatStructuredContentCharts: () => "<figure>派生图表</figure>"
    }
  });

  assert.equal(html, "<figure>派生图表</figure><table>权威数据</table>");
});
