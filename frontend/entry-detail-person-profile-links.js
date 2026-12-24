(function initWikiEntryDetailPersonProfileLinks(global) {
  function create(deps = {}) {
    const { escapeHtml } = deps;
  function mergeLegacyPersonInsightText(opinionText = "", researchText = "") {
    return [opinionText, researchText]
      .map((item) => String(item || "").trim())
      .filter((item) => item && item !== "待补充")
      .join("\n");
  }

  function extractPersonLinksFromText(value = "") {
    return String(value || "")
      .split(/\n+/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const url = firstUrlInText(line);
        if (!url) return null;
        return {
          url,
          label: line.replace(url, "").replace(/\s*[·|｜]\s*$/g, "").trim() || url,
          sourceName: personLinkSourceNameFromUrl(url)
        };
      })
      .filter(Boolean);
  }

  function personLinkSourceNameFromUrl(url = "") {
    try {
      return new URL(url).hostname.replace(/^www\./, "");
    } catch {
      return String(url || "").match(/^https?:\/\/([^/]+)/i)?.[1]?.replace(/^www\./, "") || "";
    }
  }

  function stripPersonLinkLinesText(value = "") {
    return String(value || "")
      .split(/\n+/)
      .map((line) => line.trim())
      .filter((line) => line && !firstUrlInText(line))
      .join("\n");
  }

  function hasNonLinkPersonText(value = "") {
    return stripPersonLinkLinesText(value).split(/\n+/).some((line) => line.trim() && line.trim() !== "待补充");
  }

  function hasRenderablePersonText(value = "") {
    return String(value || "").split(/\n+/).some((line) => line.trim() && line.trim() !== "待补充");
  }

  function renderPersonProfileText(value) {
    const lines = String(value || "")
      .split(/\n+/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (!lines.length) return `<p>待补充</p>`;
    if (lines.length === 1) return `<p>${renderPersonProfileLine(lines[0])}</p>`;
    return `<ul class="person-profile-list">${lines.map((line) => `<li>${renderPersonProfileLine(line)}</li>`).join("")}</ul>`;
  }

  function renderPersonProfileLine(line = "") {
    const text = String(line || "").trim();
    const url = firstUrlInText(text);
    if (!url) return escapeHtml(text);
    const label = text
      .replace(url, "")
      .replace(/\s*[·|｜]\s*原文[:：]?\s*$/g, "")
      .replace(/原文[:：]?\s*$/g, "")
      .replace(/[（(]\s*[）)]/g, "")
      .replace(/\s*[·|｜]\s*$/g, "")
      .replace(/\s*[（(]\s*$/g, "")
      .trim();
    const link = `<a class="person-inline-source-link" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" title="原文">${renderLinkIcon(url)}</a>`;
    return label ? `${escapeHtml(label)} <span class="person-inline-source">${link}</span>` : link;
  }

  function renderPersonLinkLines(lines = []) {
    const linkLines = [];
    const textLines = [];
    const seen = new Set();
    for (const line of lines || []) {
      const url = firstUrlInText(line);
      if (!url) {
        textLines.push(line);
        continue;
      }
      const key = url.replace(/[#?].*$/, "");
      if (seen.has(key)) continue;
      seen.add(key);
      linkLines.push({
        url,
        label: line.replace(url, "").replace(/\s*[·|｜]\s*$/g, "").trim() || url
      });
    }
    return [
      textLines.length ? `<div class="person-profile-text-lines">${textLines.map((line) => `<p>${escapeHtml(line)}</p>`).join("")}</div>` : "",
      linkLines.length ? renderPersonLinkPills(linkLines) : ""
    ].filter(Boolean).join("");
  }

  function firstUrlInText(value = "") {
    return String(value || "").match(/https?:\/\/[^\s)）]+/i)?.[0] || "";
  }

  function renderPersonPublicLinks(facts = [], fallbackText = "") {
    const links = [];
    const seen = new Set();
    const add = (url, label = "", sourceName = "") => {
      const cleanUrl = String(url || "").trim();
      const key = cleanUrl.replace(/[#?].*$/, "");
      if (!cleanUrl || seen.has(key)) return;
      seen.add(key);
      links.push({
        url: cleanUrl,
        label: displayPersonPublicLinkLabel({ url: cleanUrl, label, sourceName }),
        sourceName: String(sourceName || "").trim()
      });
    };
    for (const fact of facts || []) add(fact.url, fact.label || fact.sourceName, fact.sourceName);
    for (const line of String(fallbackText || "").split(/\n+/).map((item) => item.trim()).filter(Boolean)) {
      const url = firstUrlInText(line);
      if (!url) continue;
      add(url, line.replace(url, "").replace(/\s*[·|｜]\s*$/g, "").trim(), "");
    }
    if (!links.length) return renderPersonProfileText(fallbackText || "待补充");
    return renderPersonLinkPills(links);
  }

  function displayPersonPublicLinkLabel({ url = "", label = "", sourceName = "" } = {}) {
    const rawLabel = String(label || "").trim();
    const rawSource = String(sourceName || "").trim();
    const candidate = rawLabel && !looksLikeUrlText(rawLabel)
      ? rawLabel
      : (rawSource && !looksLikeUrlText(rawSource) ? rawSource : personLinkSourceNameFromUrl(url));
    return compactPublicLinkLabel(candidate || "公开资料");
  }

  function looksLikeUrlText(value = "") {
    const text = String(value || "").trim();
    return /^https?:\/\//i.test(text) || /^www\./i.test(text);
  }

  function compactPublicLinkLabel(value = "") {
    const text = String(value || "").replace(/\s+/g, " ").trim();
    if (!text) return "公开资料";
    if (text.length <= 28) return text;
    return `${text.slice(0, 26)}...`;
  }

  function renderPersonLinkPills(links = []) {
    return `<div class="person-public-link-list">${links.map((link) => `
      <a class="person-public-link" href="${escapeHtml(link.url)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(link.url)}">
        ${renderLinkIcon(link.url)}
        <span>${escapeHtml(link.label)}</span>
      </a>
    `).join("")}</div>`;
  }

  function renderLinkIcon() {
    return `<span class="person-link-icon" aria-hidden="true">↗</span>`;
  }

  function renderPersonFactList(facts = [], fallbackText = "") {
    if (!facts.length) return renderPersonProfileText(fallbackText || "待补充");
    const links = [];
    const plain = [];
    const seen = new Set();
    for (const fact of facts || []) {
      const label = fact.label || "资料";
      if (!fact.url) {
        plain.push(label);
        continue;
      }
      const key = String(fact.url || "").replace(/[#?].*$/, "");
      if (seen.has(key)) continue;
      seen.add(key);
      const meta = [fact.sourceName, fact.publishedAt].filter(Boolean).join(" · ");
      links.push({ url: fact.url, label: meta ? `${label} ${meta}` : label });
    }
    return [
      links.length ? renderPersonLinkPills(links) : "",
      plain.length ? `<ul class="person-profile-list">${plain.map((label) => `<li>${escapeHtml(label)}</li>`).join("")}</ul>` : ""
    ].filter(Boolean).join("") || renderPersonProfileText(fallbackText || "待补充");
  }

  function normalizePersonFactText(value = "") {
    return String(value || "")
      .replace(/https?:\/\/\S+/g, "")
      .replace(/[“”"'‘’\s，,。；;：:、·｜|（）()【】\[\]-]+/g, "")
      .toLowerCase()
      .slice(0, 120);
  }

    return { compactPublicLinkLabel, displayPersonPublicLinkLabel, extractPersonLinksFromText, firstUrlInText, hasNonLinkPersonText, hasRenderablePersonText, mergeLegacyPersonInsightText, normalizePersonFactText, personLinkSourceNameFromUrl, renderLinkIcon, renderPersonFactList, renderPersonLinkLines, renderPersonLinkPills, renderPersonProfileLine, renderPersonProfileText, renderPersonPublicLinks, stripPersonLinkLinesText };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiEntryDetailPersonProfileLinks = api;
})(typeof window !== "undefined" ? window : globalThis);
