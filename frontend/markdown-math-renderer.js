import katex from "katex";

const TOKEN_PREFIX = "@@WIKI_MATH_";

function protectMarkdownMath(text) {
  const placeholders = [];
  let output = String(text || "");
  output = replaceDisplayMath(output, /\$\$([\s\S]+?)\$\$/g, placeholders);
  output = replaceDisplayMath(output, /\\\[([\s\S]+?)\\\]/g, placeholders);
  output = replaceInlineMath(output, /\\\(([\s\S]+?)\\\)/g, placeholders);
  output = replaceInlineMath(output, /(^|[^\w\\$])\$([^\n$]{1,240}?[A-Za-z\\^_{}=+\-*/<>][^\n$]*?)\$(?![\w$])/g, placeholders, true);
  return { text: output, placeholders };
}

function restoreMarkdownMathHtml(html, placeholders = []) {
  let output = String(html || "");
  placeholders.forEach((item) => {
    const escapedToken = escapeRegExp(item.token);
    const rendered = renderMath(item);
    output = output
      .replace(new RegExp(`<p>\\s*${escapedToken}\\s*</p>`, "g"), rendered)
      .replace(new RegExp(escapedToken, "g"), rendered);
  });
  return output;
}

function replaceDisplayMath(text, pattern, placeholders) {
  return String(text || "").replace(pattern, (_match, body) => {
    const token = createMathToken(placeholders, body, true);
    return `\n\n${token}\n\n`;
  });
}

function replaceInlineMath(text, pattern, placeholders, keepPrefix = false) {
  return String(text || "").replace(pattern, (...args) => {
    const body = args[keepPrefix ? 2 : 1];
    if (!looksLikeFormula(body)) return args[0];
    const token = createMathToken(placeholders, body, false);
    return keepPrefix ? `${args[1]}${token}` : token;
  });
}

function createMathToken(placeholders, body, display) {
  const token = `${TOKEN_PREFIX}${placeholders.length}@@`;
  placeholders.push({ token, body: normalizeFormula(body), display });
  return token;
}

function renderMath({ body = "", display = false } = {}) {
  const safeBody = escapeHtml(body);
  const rendered = renderKatexMath(body);
  if (rendered) {
    const className = display
      ? "markdown-math markdown-math-block"
      : "markdown-math markdown-math-inline";
    return `<span class="${className}" role="math" aria-label="数学公式">${rendered}</span>`;
  }
  if (display) {
    return `<div class="markdown-math markdown-math-block" role="math" aria-label="数学公式"><code>${safeBody}</code></div>`;
  }
  return `<span class="markdown-math markdown-math-inline" role="math" aria-label="数学公式"><code>${safeBody}</code></span>`;
}

function renderKatexMath(body = "") {
  const formula = normalizeFormula(body);
  if (!formula) return "";
  try {
    return stripKatexAnnotation(katex.renderToString(formula, {
      displayMode: false,
      throwOnError: false,
      strict: "ignore",
      trust: false,
      output: "mathml"
    }));
  } catch {
    return "";
  }
}

function stripKatexAnnotation(html = "") {
  return String(html || "").replace(/<annotation\b[\s\S]*?<\/annotation>/gi, "");
}

function looksLikeFormula(value = "") {
  const text = String(value || "").trim();
  if (!text || /^\d+(?:\.\d+)?$/.test(text)) return false;
  return /[\\^_{}=+\-*/<>]|(?:\\(?:frac|sum|prod|int|sqrt|log|exp|alpha|beta|gamma|theta|lambda|sigma|mu|Delta|mathbb|mathbf|mathrm)\b)/.test(text);
}

function normalizeFormula(value = "") {
  return String(value || "")
    .replace(/\r\n/g, "\n")
    .replace(/^\s+|\s+$/g, "");
}

function escapeHtml(value = "") {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeRegExp(value = "") {
  return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export {
  protectMarkdownMath,
  restoreMarkdownMathHtml,
  renderKatexMath,
  stripKatexAnnotation
};
