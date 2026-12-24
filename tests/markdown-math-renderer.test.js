const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert/strict");
const { JSDOM } = require("jsdom");

function createMarkdownRenderer() {
  const rootDir = path.resolve(__dirname, "..");
  const dom = new JSDOM("<!doctype html><html><body></body></html>", { runScripts: "outside-only" });
  const bundle = fs.readFileSync(path.join(rootDir, "vendor", "markdown-document-renderer.js"), "utf8");
  dom.window.eval(bundle);
  return dom.window.WikiMarkdownRenderer;
}

test("markdown renderer renders Absolute Zero formulas as MathML", () => {
  const renderer = createMarkdownRenderer();
  const markdown = [
    "# 技术分析与实现讲解",
    "",
    "$$J(\\theta) := \\max_\\theta \\mathbb{E}_{z\\sim p(z)} \\left[ \\mathbb{E}_{(x,y^*)\\sim f_e(\\cdot|\\tau)} \\left[ \\lambda r^{propose}_e(\\tau, \\pi_\\theta) + \\mathbb{E}_{y\\sim\\pi^{solve}_\\theta(\\cdot|x)}[r^{solve}_e(y, y^*)] \\right] \\right]$$",
    "",
    "- 可学习性奖励：$r^{propose}_e(\\tau, \\pi_\\theta) = 1 - \\bar{r}^{solve}$。",
    "- 准确率奖励：$r^{solve}_e(y, y^*) \\in \\{0,1\\}$。"
  ].join("\n");

  const html = renderer.renderMarkdownDocument(markdown);

  assert.match(html, /<math[\s>]/);
  assert.match(html, /markdown-math-block/);
  assert.match(html, /markdown-math-inline/);
  assert.doesNotMatch(html, /\$\$/);
  assert.doesNotMatch(html, /\\theta|\\mathbb|\\pi_|\\frac/);
  assert.doesNotMatch(html, /<code>[\s\S]*r\^\{solve}/);
});

test("markdown renderer does not treat dollar amounts as formulas", () => {
  const renderer = createMarkdownRenderer();
  const html = renderer.renderMarkdownDocument("费用是 $100，收入是 $250。");

  assert.match(html, /\$100/);
  assert.match(html, /\$250/);
  assert.doesNotMatch(html, /markdown-math/);
});

test("markdown renderer normalizes malformed closing br tags without breaking internal links", () => {
  const renderer = createMarkdownRenderer();
  const html = renderer.renderMarkdownDocument("第一段。</br>\n</br>\n[流澜数智](/?view=wiki&entry=entry_1&type=公司)");

  assert.match(html, /第一段。/);
  assert.match(html, /href="\/?\?view=wiki&amp;entry=entry_1&amp;type=/);
  assert.match(html, />流澜数智<\/a>/);
  assert.doesNotMatch(html, /&lt;\/?br|<\/?br/i);
});

test("markdown renderer recognizes strong markers followed directly by Chinese text", () => {
  const renderer = createMarkdownRenderer();
  const markdown = "研究发现，包括：**参数高效微调（PEFT）**路线、**模型编辑（Model Editing）**路线、**梯度基础方法（Full FT/SFT）**、**元学习（Meta-learning）**路线以及**基于超网络（Hypernetwork）**的方法。";

  const html = renderer.renderMarkdownDocument(markdown);

  assert.match(html, /<strong>参数高效微调（PEFT）<\/strong>路线/);
  assert.match(html, /<strong>模型编辑（Model Editing）<\/strong>路线/);
  assert.match(html, /<strong>梯度基础方法（Full FT\/SFT）<\/strong>/);
  assert.match(html, /<strong>元学习（Meta-learning）<\/strong>路线以及<strong>基于超网络（Hypernetwork）<\/strong>的方法/);
  assert.doesNotMatch(html, /\*\*|WIKI_STRONG_BOUNDARY/);
});
