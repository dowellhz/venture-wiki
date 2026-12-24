(function initPersonRoleNormalizer(global) {
  "use strict";

  const ROLE_REPLACEMENTS = Object.freeze([
    [/\bCo[-\s]?Founder\s*(?:&|and)\s*CEO\b/gi, "联合创始人兼 CEO"],
    [/\bCEO\s*(?:&|and)\s*Co[-\s]?Founder\b/gi, "联合创始人兼 CEO"],
    [/\bFounder\s*(?:&|and)\s*CEO\b/gi, "创始人兼 CEO"],
    [/\bCEO\s*(?:&|and)\s*Founder\b/gi, "创始人兼 CEO"],
    [/\bCo[-\s]?Founder\b/gi, "联合创始人"],
    [/\bFounder\b/gi, "创始人"],
    [/联合创始人兼\s*(?:首席执行官|CEO)/gi, "联合创始人兼 CEO"],
    [/创始人兼\s*(?:首席执行官|CEO)/gi, "创始人兼 CEO"],
    [/董事长兼\s*(?:首席执行官|CEO)/gi, "董事长兼 CEO"],
    [/首席执行官/gi, "CEO"]
  ]);

  function normalizePersonRole(value = "", { fallback = "" } = {}) {
    const roles = normalizePersonRoles(value);
    return roles.length ? roles.join("、") : fallback;
  }

  function normalizePersonRoles(value = "") {
    let text = Array.isArray(value) ? value.join("、") : String(value || "");
    for (const [pattern, replacement] of ROLE_REPLACEMENTS) text = text.replace(pattern, replacement);
    const roles = unique(text
      .split(/[、,，;；/|｜]+/)
      .map(cleanRole)
      .filter(Boolean));
    return collapseSemanticRoles(roles);
  }

  function mergePersonRoles(...values) {
    return normalizePersonRole(values.flat().filter(Boolean).join("、"));
  }

  function collapseSemanticRoles(roles = []) {
    const next = [...roles];
    const hasCoFounder = next.some((role) => role === "联合创始人");
    const hasFounder = next.some((role) => role === "创始人");
    const hasCeo = next.some((role) => role === "CEO");
    if (hasCoFounder && hasCeo) {
      replaceRoles(next, ["联合创始人", "创始人", "CEO", "创始人兼 CEO"], "联合创始人兼 CEO");
    } else if (hasFounder && hasCeo) {
      replaceRoles(next, ["创始人", "CEO"], "创始人兼 CEO");
    }
    suppressCoveredRoles(next, "联合创始人兼 CEO", ["联合创始人", "创始人兼 CEO", "创始人", "CEO"]);
    suppressCoveredRoles(next, "创始人兼 CEO", ["创始人", "CEO"]);
    suppressCoveredRoles(next, "董事长兼 CEO", ["董事长", "CEO"]);
    return unique(next.filter(Boolean));
  }

  function replaceRoles(roles, covered, replacement) {
    const firstIndex = roles.findIndex((role) => covered.includes(role));
    if (firstIndex < 0) return;
    for (let index = 0; index < roles.length; index += 1) {
      if (covered.includes(roles[index])) roles[index] = "";
    }
    roles[firstIndex] = replacement;
  }

  function suppressCoveredRoles(roles, combinedRole, covered) {
    if (!roles.includes(combinedRole)) return;
    for (let index = 0; index < roles.length; index += 1) {
      if (roles[index] !== combinedRole && covered.includes(roles[index])) roles[index] = "";
    }
  }

  function cleanRole(value = "") {
    return String(value || "")
      .replace(/\s*兼\s*/g, "兼")
      .replace(/兼CEO$/i, "兼 CEO")
      .replace(/\s+/g, " ")
      .trim();
  }

  function unique(values = []) {
    const seen = new Set();
    return values.filter((value) => {
      const key = String(value || "").replace(/\s+/g, "").toLowerCase();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  const api = {
    mergePersonRoles,
    normalizePersonRole,
    normalizePersonRoles
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.PersonRoleNormalizer = api;
})(typeof window !== "undefined" ? window : globalThis);
