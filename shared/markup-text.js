(function initWikiMarkupText(global) {
  "use strict";
  const parser = typeof module !== "undefined" && module.exports ? require("parse5") : null;
  const entities = { amp: "&", gt: ">", lt: "<", quot: '"', apos: "'", nbsp: " ", emsp: " ", ensp: " " };

  // Decode each reference exactly once. Text returned here still needs output escaping.
  function decodeReferences(value) {
    return String(value ?? "").replace(/&(amp|lt|gt|quot|apos|nbsp|emsp|ensp|#\d{1,7}|#x[\da-f]{1,6});/gi, (match, name) => {
      const key = name.toLowerCase();
      if (key[0] !== "#") return entities[key];
      const code = key[1] === "x" ? Number.parseInt(key.slice(2), 16) : Number(key.slice(1));
      if (!code || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return match;
      return code === 160 ? " " : String.fromCodePoint(code);
    });
  }

  function parseInert(source) {
    if (parser) return /<(?:html|head|body)\b/i.test(source) ? parser.parse(source) : parser.parseFragment(source);
    const template = global.document.createElement("template");
    template.innerHTML = source;
    return template.content;
  }

  function markupToText(value, separator = " ") {
    const source = String(value ?? "");
    if (!source.includes("<")) return decodeReferences(source).replace(/\s+/g, " ").trim();
    const stack = [parseInert(source)];
    const parts = [];
    while (stack.length) {
      const node = stack.pop();
      const name = node.nodeName.toLowerCase();
      if (["head", "script", "style", "template", "noscript"].includes(name)) continue;
      if (name === "#text") parts.push(node.nodeValue ?? node.value);
      const children = node.childNodes;
      if (children) for (let i = children.length - 1; i >= 0; i -= 1) stack.push(children[i]);
    }
    return parts.join(separator).replace(/\s+/g, " ").trim();
  }

  const api = { decodeReferences, markupToText };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else global.WikiMarkupText = api;
})(typeof window === "undefined" ? globalThis : window);
