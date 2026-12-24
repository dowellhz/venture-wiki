"use strict";

const BLOCK_PATTERN = /just a moment|attention required|access denied|verify you are human|are you a robot|cloudflare|安全验证|人机验证|滑动验证|验证码|访问异常/i;
const PAYWALL_PATTERN = /subscribe to continue|sign in to read|members only|already a subscriber|付费阅读|订阅后继续/i;
const SOFT_404_PATTERN = /page not found|404 not found|doesn't exist|has been removed|页面不存在|内容不存在|文章已删除/i;
const SPA_MARKERS = [
  /<div\s+id=["'](?:root|app|__next|__nuxt)["'][^>]*>\s*<\/div>/i,
  /<script\s+id=["']__NEXT_DATA__["']/i
];
const LOGIN_PATH = /\/(?:login|signin|sign-in|auth|account\/login)(?:\/|\?|$|#)/i;
const RENDERABLE_SIGNALS = new Set([
  "transport_error",
  "anti_bot_status",
  "empty_body",
  "block_page",
  "spa_shell",
  "ai_invalid",
  "noisy_text"
]);

function createPageContentQualityService({
  minTextLength = 80,
  suspiciousTextLength = 300
} = {}) {
  function assess(page = {}) {
    const text = String(page.text || page.rawMarkdown || "").trim();
    const rawHtml = String(page.rawHtml || "");
    const statusCode = Number(page.statusCode || 0);
    const signals = [];

    if (page.error && !statusCode) signals.push("transport_error");
    if ([403, 412, 429, 521, 567].includes(statusCode)) signals.push("anti_bot_status");
    else if (statusCode >= 400) signals.push("http_error");
    if (text.length < minTextLength) signals.push("empty_body");
    else if (text.length < suspiciousTextLength) signals.push("content_too_short");
    if (BLOCK_PATTERN.test(`${page.title || ""}\n${text.slice(0, 5000)}\n${rawHtml.slice(0, 5000)}`)) {
      signals.push("block_page");
    }
    if (PAYWALL_PATTERN.test(text.slice(0, 5000))) signals.push("paywall");
    if (SOFT_404_PATTERN.test(`${page.title || ""}\n${text.slice(0, 2000)}`)) signals.push("soft_404");
    if (isLoginRedirect(page.url, page.finalUrl)) signals.push("login_wall");
    if (text.length < suspiciousTextLength && SPA_MARKERS.some((pattern) => pattern.test(rawHtml))) {
      signals.push("spa_shell");
    }
    if (page.noisy === true) signals.push("noisy_text");

    const badSignals = new Set([
      "transport_error",
      "anti_bot_status",
      "http_error",
      "empty_body",
      "block_page",
      "soft_404",
      "login_wall",
      "spa_shell",
      "ai_invalid",
      "paywall",
      "noisy_text"
    ]);
    const suspiciousSignals = new Set(["content_too_short"]);
    let verdict = "good";
    let score = 100;
    for (const signal of signals) {
      if (badSignals.has(signal)) {
        verdict = "bad";
        score -= 25;
      } else if (suspiciousSignals.has(signal)) {
        if (verdict !== "bad") verdict = "suspicious";
        score -= 10;
      }
    }
    return { verdict, score: Math.max(0, score), signals: Array.from(new Set(signals)) };
  }

  function shouldRender(quality = {}) {
    if (quality.verdict !== "bad") return false;
    if (quality.signals?.includes("login_wall") || quality.signals?.includes("paywall")) return false;
    return (quality.signals || []).some((signal) => RENDERABLE_SIGNALS.has(signal));
  }

  function applyAiAudit(quality = {}, audit = {}) {
    if (audit.valid !== false) return quality;
    return {
      verdict: "bad",
      score: 0,
      signals: Array.from(new Set([...(quality.signals || []), "ai_invalid"])),
      aiReason: audit.reason || ""
    };
  }

  return { applyAiAudit, assess, shouldRender };
}

function isLoginRedirect(url, finalUrl) {
  if (!finalUrl || finalUrl === url) return false;
  return LOGIN_PATH.test(String(finalUrl)) && !LOGIN_PATH.test(String(url || ""));
}

module.exports = {
  createPageContentQualityService
};
