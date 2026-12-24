const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createEntryPdfService,
  __private
} = require("../report/entry-pdf-service.js");
const {
  keyValueLayout,
  readableUrl
} = require("../report/entry-pdf-layout.js");
const {
  referenceDisplayDetail
} = require("../report/entry-pdf-source-references.js");

test("entry pdf key-value parser ignores colons inside market scope parentheses", () => {
  assert.deepEqual(
    __private.parsePdfKeyValueLine("全球市场规模：根据Wohlers Associates数据，2024年全球增材制造行业总营收约为214亿美元[2]。"),
    {
      key: "全球市场规模",
      value: "根据Wohlers Associates数据，2024年全球增材制造行业总营收约为214亿美元[2]。"
    }
  );

  assert.equal(
    __private.parsePdfKeyValueLine("中国市场（口径：中国大陆地区，含设备、材料、服务）：根据中国增材制造产业联盟数据，2024年中国3D打印产业规模约为人民币540亿元[3]。"),
    null
  );
});

test("entry pdf uses stacked layout for long measured labels", () => {
  assert.deepEqual(keyValueLayout(90, 500), {
    stacked: false,
    labelWidth: 90
  });
  assert.deepEqual(keyValueLayout(180, 500), {
    stacked: true,
    labelWidth: 500
  });
  assert.equal(readableUrl("https://www.hkexnews.hk/listedco/listconews/sehk/2026/report.pdf"), "hkexnews.hk / report.pdf");
});

test("entry pdf source references show domains while keeping links separately", () => {
  assert.equal(
    referenceDisplayDetail("https://www.hkexnews.hk/report.pdf", "https://www.hkexnews.hk/report.pdf"),
    "hkexnews.hk"
  );
  assert.equal(referenceDisplayDetail("招股书.pdf", ""), "招股书.pdf");
});

test("entry pdf skips sections for complete markdown industry reports", () => {
  assert.equal(__private.shouldRenderPdfSections({
    type: "行业",
    renderMode: "markdown",
    companyIntro: "# 摘要\n\n完整行业研究报告。",
    sections: { 行业规模: "重复拆分内容" }
  }), false);

  assert.equal(__private.shouldRenderPdfSections({
    type: "行业",
    renderMode: "markdown",
    companyIntro: "",
    sections: { 行业规模: "兜底内容" }
  }), true);

  assert.equal(__private.shouldRenderPdfSections({
    type: "公司",
    renderMode: "",
    companyIntro: "公司介绍",
    sections: { 核心业务: "业务内容" }
  }), true);
});

test("entry pdf hides internal browser-local source paths", () => {
  const detail = __private.sourceDetailForPdfRef({
    title: "星辰天合招股书.pdf",
    path: "browser-local://sehk26012700111_c.pdf"
  }, { kind: "file" });

  assert.equal(detail, "星辰天合招股书.pdf");
});

test("entry pdf reuses webpage module visibility and canonical section order", () => {
  const sections = __private.visibleOrderedSections({
    type: "公司",
    companyIntro: [
      "1. 一句话简介",
      "测试公司是一家企业级软件服务商。",
      "3. 创始团队",
      "团队来自企业软件和数据基础设施领域。",
      "6. 商业模式",
      "通过软件许可和服务收费。"
    ].join("\n"),
    sections: {
      公司简介: "测试公司是一家企业级软件服务商。",
      CEO: "张三，创始人兼CEO。",
      创始团队: "团队来自企业软件和数据基础设施领域。",
      核心业务: "核心业务覆盖数据平台和智能运维。",
      商业模式: "通过软件许可和服务收费。"
    }
  });

  assert.deepEqual(sections.map(([title]) => title), ["CEO", "核心业务"]);
});

test("entry pdf paginates long paragraphs without dropping text", () => {
  const rendered = [];
  const doc = {
    x: 20,
    y: 160,
    page: {
      height: 200,
      margins: { top: 20, right: 20, bottom: 20, left: 20 }
    },
    font() { return this; },
    fontSize() { return this; },
    fillColor() { return this; },
    heightOfString(value) {
      return Math.max(10, Math.ceil(String(value || "").length / 10) * 10);
    },
    text(value) {
      rendered.push(String(value || ""));
      this.y += this.heightOfString(value);
      return this;
    },
    addPage() {
      this.y = this.page.margins.top;
      return this;
    },
    moveDown() { return this; }
  };
  const paragraph = "Qventus正在扩展医院工作流自动化能力。".repeat(20);

  require("../report/entry-pdf-section-renderer.js").__private.renderParagraph(doc, paragraph);

  assert.equal(rendered.join(""), paragraph);
  assert.ok(rendered.length > 1);
  assert.ok(doc.y <= doc.page.height - doc.page.margins.bottom);
});

test("entry pdf service renders decorated structured content with shared CJK fonts", async () => {
  const service = createEntryPdfService({
    readEntryPdfBundle: async () => ({
      entry: {
        id: "entry_pdf_visual",
        title: "视觉回归公司",
        type: "公司",
        summary: "用于验证共享 PDF 页面基础层。",
        companyIntro: [
          "> 类型：公司",
          "",
          "## 客户",
          "",
          "| 客户 | 收入贡献 | 风险与问题 |",
          "| --- | --- | --- |",
          "| 客户 A | 52% | 集中度较高 |",
          "| 客户 B | 28% | 量产节奏待核实 |"
        ].join("\n"),
        sections: {
          核心业务: "提供企业级软件服务。"
        },
        sourceIds: []
      },
      state: {
        entries: [],
        sources: []
      }
    })
  });
  const result = await service.renderEntryPdf("entry_pdf_visual");
  const source = result.buffer.toString("latin1");
  assert.equal(result.ok, true);
  assert.equal(result.buffer.subarray(0, 4).toString("latin1"), "%PDF");
  assert.match(source, /SourceHanSansSC-(?:Regular|Bold)/);
  assert.match(source, /SourceHanSerifSC-Regular/);
  assert.ok((source.match(/\/Type\s*\/Page\b/g) || []).length >= 1);
});
