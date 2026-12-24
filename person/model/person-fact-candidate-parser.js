(function initWikiPersonFactCandidateParser(global) {
  function parseHistoryRows(text) {
    const rows = [];
    for (const line of splitMeaningfulLines(text)) {
      const parts = line.split(/\s*[·|]\s*/).map((item) => item.trim()).filter(Boolean);
      if (parts.length >= 2 && /大学|学院|Institute|University|School/i.test(parts[0])) {
        rows.push({ kind: "education", value: { school: parts[0], degree: parts[1] || "", field: parts[2] || "", period: parts.slice(3).join(" · ") } });
      } else if (parts.length >= 2 && !/新闻|观点|认为|表示/.test(line)) {
        rows.push({ kind: /当前|至今|present/i.test(line) ? "current_role" : "work_experience", value: { organization: parts[0], role: parts[1], period: parts.slice(2).join(" · ") } });
      }
    }
    return rows;
  }

  function extractNaturalFacts(line = "", source = {}) {
    const facts = [];
    const text = String(line || "").replace(/\s+/g, " ").trim();
    const companyName = String(source.meta?.companyName || "").trim();
    if (companyName && text.includes(companyName) && /现任|担任|出任|任/.test(text) && /CEO|首席执行官|创始人|联合创始人|董事长|总经理|负责人/.test(text)) {
      facts.push({
        kind: "current_role",
        confidence: 0.78,
        value: {
          organization: companyName,
          role: inferRoleFromText(text),
          isCurrent: true,
          period: "当前任职"
        }
      });
    }
    for (const work of extractPastWorkFromLine(text)) {
      facts.push({
        kind: "work_experience",
        confidence: 0.7,
        value: work
      });
    }
    return facts;
  }

  function inferRoleFromText(text = "") {
    if (/联合创始人/.test(text) && /CEO|首席执行官/.test(text)) return "联合创始人兼 CEO";
    if (/创始人/.test(text) && /CEO|首席执行官/.test(text)) return "创始人兼 CEO";
    if (/董事长/.test(text) && /CEO|首席执行官/.test(text)) return "董事长兼 CEO";
    if (/首席执行官/.test(text)) return "首席执行官";
    if (/CEO/i.test(text)) return "CEO";
    if (/总经理/.test(text)) return "总经理";
    if (/负责人/.test(text)) return "负责人";
    return "职务";
  }

  function extractPastWorkFromLine(text = "") {
    const results = [];
    const patterns = [
      /曾任([^，。,；;]{2,40}?)(?:的)?([^，。,；;]{2,30}?)(?:，|,|。|；|;|$)/g,
      /历任([^，。,；;]{2,40}?)(?:的)?([^，。,；;]{2,30}?)(?:，|,|。|；|;|$)/g
    ];
    for (const pattern of patterns) {
      for (const match of text.matchAll(pattern)) {
        const organization = cleanLeadingText(match[1]);
        const role = cleanLeadingText(match[2]);
        if (!organization || !role || /毕业|博士|硕士|本科/.test(`${organization}${role}`)) continue;
        results.push({ organization, role, isCurrent: false });
      }
    }
    return results;
  }

  function cleanLeadingText(value = "") {
    return String(value || "")
      .replace(/^(在|于|其|并|和|与|及|担任|作为|获得|获)/, "")
      .replace(/^(了|的)/, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function splitMeaningfulLines(text) {
    return String(text || "")
      .split(/\n+|。|；|;/)
      .map((line) => line.replace(/^[-*]\s*/, "").trim())
      .filter((line) => line.length >= 4 && !/^待补充$/.test(line));
  }

  function detectSourceType(url = "", sourceName = "", text = "") {
    const haystack = `${url} ${sourceName} ${text}`.toLowerCase();
    if (/sec\.gov|hkex|sse|szse|公告|年报|招股书/.test(haystack)) return "official";
    if (/法院|监管|处罚|裁判|失信/.test(haystack)) return "regulatory";
    if (/twitter|x\.com|微博|知乎|medium|substack/.test(haystack)) return "social";
    if (/scholar|orcid|university|大学|实验室/.test(haystack)) return "academic";
    return "manual";
  }

  function attachFactSource(value = {}, evidence = {}) {
    return {
      ...(value || {}),
      sourceUrl: value.sourceUrl || evidence.url || "",
      sourceName: value.sourceName || evidence.sourceName || "",
      sourceType: value.sourceType || evidence.sourceType || ""
    };
  }

  const api = {
    parseHistoryRows,
    extractNaturalFacts,
    inferRoleFromText,
    extractPastWorkFromLine,
    cleanLeadingText,
    splitMeaningfulLines,
    detectSourceType,
    attachFactSource
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiPersonFactCandidateParser = api;
})(typeof window !== "undefined" ? window : globalThis);
