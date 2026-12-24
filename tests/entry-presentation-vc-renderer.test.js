"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const JSZip = require("jszip");

const {
  coverDisplayTitle,
  createEntryPresentationVcRenderer,
  resolveCoverCadence
} = require("../report/pptx/entry-presentation-vc-renderer.js");
const {
  vcContentTitleLayout,
  vcNarrativeContentLayout,
  vcNumberedInsightLayout,
  renderVcLabelledList,
  vcSimpleBulletLayout,
  vcTakeawayLayout,
  stripVcBulletOrdinal
} = require("../report/pptx/entry-presentation-vc-renderer-support.js");
const {
  VC_TABLE_PALETTE
} = require("../report/pptx/entry-presentation-vc-table-renderer.js");
const {
  buildVcSplitCardItems,
  vcSplitCardLayout
} = require("../report/pptx/entry-presentation-vc-layout-renderer.js");
const {
  VC_PRESENTATION_THEME
} = require("../report/pptx/presentation-vc-theme.js");
const {
  inspectPptxBuffer
} = require("../report/pptx/pptx-render-inspector.js");
const {
  finalizePresentationPlan
} = require("../report/pptx/presentation-plan-finalizer.js");

test("VC renderer creates editable Engineer Notebook slides with readable charts and bounded tables", async () => {
  const plan = {
    title: "医疗行业周报",
    entryType: "速递",
    profile: "vc-light",
    slides: [
      { kind: "cover", title: "医疗行业周报", subtitle: "资本正在回到临床确定性。", generatedAt: "2026-08-01T00:00:00.000Z" },
      { kind: "section", number: "01", kicker: "MARKET SIGNAL", title: "先看资金结构", statement: "建立本周资本坐标。", colorRole: "navy" },
      { kind: "thesis", title: "本周最重要的变化", statement: "创新药和医疗 AI 构成资金主线。", support: ["国内偏临床后期资产", "海外偏平台型技术"] },
      { kind: "metrics", title: "一周市场快照", metrics: [
        { label: "融资事件", value: "17 起", detail: "国内 6 起，海外 11 起" },
        { label: "披露金额", value: "46.73 亿元", detail: "按公开金额折算" },
        { label: "重点交易", value: "6 家", detail: "进入本周跟踪清单" }
      ] },
      { kind: "chart", title: "创新药仍是融资最密集赛道", chartType: "bar", takeaway: "资金优先追逐临床确定性。", series: [{ name: "事件数", labels: ["创新药", "医疗AI", "诊断"], values: [7, 5, 3] }] },
      { kind: "table", title: "重点交易保持简洁可读", headers: ["公司", "轮次", "金额", "方向"], rows: [
        ["清普生物", "C轮", "6亿元", "创新药"],
        ["Coultreon", "A轮", "1.25亿美元", "免疫疾病"],
        ["椎元医学", "A+轮", "2500万元", "再生医学"]
      ] },
      { kind: "deal", title: "重点交易", company: "清普生物", round: "C轮", amount: "约6亿元人民币", thesis: "成熟产品商业化能力获得多家机构集中认可。", highlights: ["中美双报商业化基础", "产业资本参与"], risks: ["适应证扩展仍待验证"] },
      { kind: "bullets", title: "下一步观察什么", bullets: ["临床里程碑是否按期推进", "海外商业化能否兑现"] },
      { kind: "sources", title: "来源说明", sources: [], note: "测试来源页。" }
    ]
  };
  const renderer = createEntryPresentationVcRenderer();

  const buffer = await renderer.render(plan);
  const inspection = inspectPptxBuffer(buffer, { expectedSlideCount: plan.slides.length });

  assert.equal(inspection.ok, true);
  assert.ok(buffer.includes(Buffer.from("医疗行业周报")));
  assert.ok(buffer.includes(Buffer.from("ppt/charts/chart1.xml")));
  assert.ok(buffer.includes(Buffer.from("清普生物")));
});

test("VC renderer rotates dense growth labels to keep twelve periods readable", async () => {
  const renderer = createEntryPresentationVcRenderer();
  const buffer = await renderer.render({
    slides: [
      { kind: "cover", title: "AI 行业投融资月报" },
      {
        kind: "chart",
        title: "最近 12 个月融资事件数走势",
        chartType: "line",
        series: [{
          name: "融资事件数",
          labels: ["25-08", "25-09", "25-10", "25-11", "25-12", "26-01", "26-02", "26-03", "26-04", "26-05", "26-06", "26-07"],
          values: [2, 3, 4, 3, 5, 4, 6, 7, 5, 8, 10, 12]
        }]
      }
    ]
  });
  const archive = await JSZip.loadAsync(buffer);
  const chartName = Object.keys(archive.files).find((name) => /^ppt\/charts\/chart\d+\.xml$/.test(name));
  const chartXml = await archive.file(chartName).async("text");

  assert.match(chartXml, /<a:bodyPr rot="-2700000"\/>/);
  assert.match(chartXml, /<a:defRPr sz="1100"/);
});

test("VC renderer keeps long titles clear of the kicker and labels monthly reports correctly", () => {
  const layout = vcContentTitleLayout("中国医疗器械聚焦神经介入与脑机接口，国产替代+出海双逻辑");

  assert.equal(layout.fontSize, 35);
  assert.equal(layout.titleY, 0.88);
  assert.ok(layout.lineY > layout.titleY + layout.height);
  assert.equal(resolveCoverCadence("医疗行业投融资月度趋势观察"), "MONTHLY");
  assert.equal(resolveCoverCadence("医疗融资周报"), "WEEKLY");
  assert.equal(resolveCoverCadence("医疗行业趋势观察"), "REPORT");
  assert.equal(coverDisplayTitle("医疗行业投融资月度趋势观察（2026-07-02 至 2026-08-01）"), "医疗行业投融资月报");
});

test("VC deal lists keep bullet markers separate from wrapping body text", () => {
  const calls = [];
  const slide = {
    addText: (text, options) => calls.push({ text, options })
  };

  renderVcLabelledList(slide, "值得关注", [
    "产品覆盖出血、缺血及通路类全产品线，集采下组合竞争优势。"
  ], 6.85, 2, "00876A");

  assert.equal(calls[1].text, "•");
  assert.doesNotMatch(calls[2].text, /^•/);
  assert.ok(calls[2].options.x > calls[1].options.x);
  assert.equal(calls[1].options.y, calls[2].options.y);
});

test("VC renderer applies the industry-neutral investment illustration to non-healthcare covers", async () => {
  const renderer = createEntryPresentationVcRenderer();
  const buffer = await renderer.render({
    slides: [
      { kind: "cover", title: "通用 VC 投资月报", subtitle: "资本、产业与组合研究" },
      { kind: "sources", title: "来源说明", sources: [] }
    ]
  });

  assert.equal(inspectPptxBuffer(buffer, { expectedSlideCount: 2 }).ok, true);
  const archive = await JSZip.loadAsync(buffer);
  assert.ok(Object.keys(archive.files).some((name) => name.startsWith("ppt/media/image")));
});

test("VC renderer applies distinct illustrations to section, focus and methodology layouts", async () => {
  const renderer = createEntryPresentationVcRenderer();
  const plan = finalizePresentationPlan({
    entryRevision: "illustrated-layouts",
    slides: [
      { kind: "cover", title: "通用 VC 投资月报" },
      { kind: "section", number: "01", title: "市场结构", statement: "先建立资本坐标。" },
      {
        kind: "bullets",
        title: "核心判断",
        visualGroupId: "investment-view",
        bullets: ["资金正在向证据更充分的项目集中。"]
      },
      {
        kind: "bullets",
        title: "同组延续判断",
        visualGroupId: "investment-view",
        bullets: ["同一视觉分组不重复嵌入判断插图。"]
      },
      { kind: "sources", title: "模板说明", sources: [] }
    ]
  });

  const buffer = await renderer.render(plan);
  const archive = await JSZip.loadAsync(buffer);
  const media = Object.keys(archive.files).filter((name) => /^ppt\/media\/image/.test(name));

  assert.equal(inspectPptxBuffer(buffer, { expectedSlideCount: 5 }).ok, true);
  assert.equal(media.length, 4);
});

test("VC renderer keeps long narrative table rows within editable table cells", async () => {
  const renderer = createEntryPresentationVcRenderer();
  const plan = {
    title: "医疗行业投融资月报",
    entryType: "速递",
    profile: "vc-light",
    slides: [{ kind: "cover", title: "医疗行业投融资月报" }, {
      kind: "table",
      title: "待核验样本",
      headers: ["公司", "轮次", "披露信息", "风险说明"],
      rows: Array.from({ length: 5 }, (_value, index) => [
        `Company ${index + 1}`,
        "A轮",
        "4600万美元；预防健康平台；多家机构参投",
        "公司官网与公开报道不一致，需要进一步核验融资真实性"
      ])
    }]
  };

  const buffer = await renderer.render(plan);
  const inspection = inspectPptxBuffer(buffer, { expectedSlideCount: 2 });

  assert.equal(inspection.ok, true);
  assert.ok(buffer.includes(Buffer.from("公司官网与公开报道不一致")));
});

test("VC table palette follows the Engineer Notebook page colors", () => {
  assert.equal(VC_TABLE_PALETTE, VC_PRESENTATION_THEME.components.table);
});

test("VC numbered insight typography grows when a slide has fewer points", () => {
  const single = vcNumberedInsightLayout(1, 4.5, 19);
  const dense = vcNumberedInsightLayout(4, 4.5, 19);

  assert.ok(single.fontSize > dense.fontSize);
  assert.ok(single.itemHeight > dense.itemHeight);
  assert.ok(dense.fontSize >= 19);
});

test("VC numbered insights do not repeat source ordinals in their body", () => {
  assert.equal(stripVcBulletOrdinal("3. 低成本模型成为商业刚需。"), "低成本模型成为商业刚需。");
  assert.equal(stripVcBulletOrdinal("普通结论"), "普通结论");
});

test("VC simple bullet markers align to the first text line instead of the whole item box", () => {
  const layout = vcSimpleBulletLayout(3, 4.4, 19);
  const markerCenter = layout.markerOffset + layout.markerSize / 2;
  const firstLineCenter = (layout.fontSize * 1.1 / 72) / 2;

  assert.equal(markerCenter, firstLineCenter);
  assert.ok(markerCenter < layout.itemHeight / 2);
  assert.ok(layout.itemHeight > 1.1);
});

test("VC sparse narrative layouts use the available lower half instead of clustering at the top", () => {
  const numbered = vcNumberedInsightLayout(3, 4.5, 19);
  const simple = vcSimpleBulletLayout(2, 4.5, 19);

  assert.ok(numbered.itemHeight >= 1.4);
  assert.ok(simple.itemHeight >= 1.7);
});

test("VC split cards rejoin punctuation continuations and use an asymmetric three-card layout", () => {
  const cards = buildVcSplitCardItems([
    "行业分类：输入事件已经过系统结构化分类。",
    "轮次分类：按种子轮、天使轮、Pre-A轮、A轮、其他/未标准化、",
    "未披露轮次九类。",
    "金额标准化：外币按披露时的标准化人民币估算值计入。"
  ]);
  const layout = vcSplitCardLayout(cards.length, 1.82);

  assert.deepEqual(cards.map((item) => item.heading), ["行业分类", "轮次分类", "金额标准化"]);
  assert.match(cards[1].body, /其他\/未标准化、未披露轮次九类/);
  assert.equal(layout.length, 3);
  assert.ok(layout[2].w > layout[0].w);
  assert.ok(layout[2].y > layout[0].y);
});

test("VC narrative takeaway reserves a separate conclusion band", () => {
  const withoutTakeaway = vcNarrativeContentLayout(1.82, "");
  const withTakeaway = vcNarrativeContentLayout(1.82, "资本继续集中，但样本量仍不足。");

  assert.equal(withoutTakeaway.takeawayY, null);
  assert.ok(withTakeaway.takeawayY > 5.5);
  assert.ok(withTakeaway.contentHeight < withoutTakeaway.contentHeight);
});

test("VC takeaway reserves more vertical space without dropping below the theme body minimum", () => {
  const short = vcTakeawayLayout("短结论");
  const long = vcTakeawayLayout("长结论".repeat(80));

  assert.ok(long.height > short.height);
  assert.equal(long.fontSize, VC_PRESENTATION_THEME.minimumFontSizes.body);
});

test("VC renderer keeps structured timeline and matrix layouts as editable native objects", async () => {
  const renderer = createEntryPresentationVcRenderer({ healthcareCoverImagePath: "" });
  const plan = finalizePresentationPlan({
    title: "医疗投资观察",
    entryRevision: "phase-3-native-layouts",
    slides: [
      { kind: "cover", title: "医疗投资观察" },
      {
        kind: "bullets",
        title: "关键融资里程碑",
        bullets: ["A 轮", "B 轮"],
        timeline: [
          { date: "2025-03", label: "完成 A 轮" },
          { date: "2026-06", label: "完成 B 轮" }
        ],
        layoutIntent: {
          family: "timeline",
          density: "normal",
          emphasis: "comparison",
          groupId: "deal-flow",
          continuation: false
        }
      },
      {
        kind: "bullets",
        title: "项目组合矩阵",
        bullets: ["项目甲", "项目乙"],
        matrix: {
          xLabel: "商业确定性",
          yLabel: "技术差异化",
          items: [
            { label: "项目甲", x: 75, y: 80 },
            { label: "项目乙", x: 45, y: 62 }
          ]
        },
        layoutIntent: {
          family: "matrix",
          density: "normal",
          emphasis: "comparison",
          groupId: "investment-view",
          continuation: false
        }
      },
      { kind: "sources", title: "来源说明" }
    ]
  });

  const buffer = await renderer.render(plan);
  const inspection = inspectPptxBuffer(buffer, { expectedSlideCount: 4 });

  assert.equal(inspection.ok, true);
  assert.ok(buffer.includes(Buffer.from("2025-03")));
  assert.ok(buffer.includes(Buffer.from("商业确定性")));
  assert.ok(buffer.includes(Buffer.from("项目甲")));
});
