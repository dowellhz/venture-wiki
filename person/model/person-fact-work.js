(function initWikiPersonFactWork(global) {
  const personRoleNormalizer = typeof require === "function"
    ? require("../person-role-normalizer.js")
    : global.PersonRoleNormalizer;
  const { mergePersonRoles, normalizePersonRole } = personRoleNormalizer;

  function createPersonFactWork({
    normalizeFact,
    normalizeFactValue,
    preferredFact,
    factCompletenessScore,
    normalizeDisplayLine,
    compactPeriod,
    factCompanyName
  } = {}) {
    function dedupePersonWorkFacts(facts = []) {
      const byKey = new Map();
      for (const fact of facts || []) {
        const value = fact.normalizedValue || fact.value || {};
        const key = [
          normalizeDisplayLine(factCompanyName(value) || value.companyName || ""),
          normalizeDisplayLine(value.role || value.title || ""),
          normalizeDisplayLine(value.period || compactPeriod(value) || (value.isCurrent ? "当前任职" : "")),
          normalizeDisplayLine(value.location || "")
        ].join(":");
        if (!key.replace(/:/g, "")) continue;
        const current = byKey.get(key);
        if (!current || factCompletenessScore(fact) > factCompletenessScore(current)) byKey.set(key, fact);
      }
      return Array.from(byKey.values());
    }

    function mergeCurrentWorkFacts(facts = []) {
      const currentByOrg = new Map();
      const other = [];
      for (const fact of dedupePersonWorkFacts(facts)) {
        const value = fact.normalizedValue || fact.value || {};
        const isCurrent = fact.factType === "current_role" || value.isCurrent || /当前|至今|present/i.test(String(value.period || value.endDate || ""));
        const orgKey = normalizeDisplayLine(factCompanyName(value) || value.companyName || "");
        if (!isCurrent || !orgKey) {
          other.push(fact);
          continue;
        }
        const existing = currentByOrg.get(orgKey);
        currentByOrg.set(orgKey, existing ? mergeCurrentWorkFact(existing, fact) : markCurrentWorkFact(fact));
      }
      return [...currentByOrg.values(), ...other];
    }

    function mergeCurrentWorkFact(left = {}, right = {}) {
      const leftValue = left.normalizedValue || left.value || {};
      const rightValue = right.normalizedValue || right.value || {};
      const mergedValue = {
        ...leftValue,
        ...rightValue,
        organization: factCompanyName(leftValue) || factCompanyName(rightValue) || leftValue.companyName || rightValue.companyName || "",
        role: mergeRoleText(leftValue.role || leftValue.title || "", rightValue.role || rightValue.title || ""),
        period: "当前任职",
        isCurrent: true,
        description: [leftValue.description, rightValue.description].filter(Boolean).join("；")
      };
      return normalizeFact({
        ...preferredFact(left, right),
        factType: "current_role",
        value: mergedValue,
        normalizedValue: normalizeFactValue("current_role", mergedValue),
        evidenceIds: Array.from(new Set([...(left.evidenceIds || []), ...(right.evidenceIds || [])])),
        confidence: Math.max(Number(left.confidence || 0), Number(right.confidence || 0))
      });
    }

    function markCurrentWorkFact(fact = {}) {
      const value = {
        ...(fact.normalizedValue || fact.value || {}),
        period: "当前任职",
        isCurrent: true
      };
      return normalizeFact({
        ...fact,
        factType: fact.factType === "work_experience" ? "work_experience" : "current_role",
        value,
        normalizedValue: normalizeFactValue(fact.factType || "current_role", value)
      });
    }

    return {
      dedupePersonWorkFacts,
      mergeCurrentWorkFacts,
      mergeCurrentWorkFact,
      markCurrentWorkFact,
      mergeRoleText,
      rolesEquivalent,
      isDisplayableWorkFact,
      isLikelyOrganizationName
    };
  }

  function mergeRoleText(left = "", right = "") {
    return mergePersonRoles(left, right);
  }

  function rolesEquivalent(left = "", right = "") {
    const normalize = (value) => normalizePersonRole(value)
      .replace(/[“”"'‘’\s，,。；;：:、·｜|（）()【】\[\]-]+/g, "")
      .toLowerCase();
    const a = normalize(left);
    const b = normalize(right);
    return Boolean(a && b && (a === b || a.includes(b) || b.includes(a)));
  }

  function isDisplayableWorkFact(fact = {}) {
    const value = fact.normalizedValue || fact.value || {};
    const organization = String(value.resolvedCompanyName || value.organization || value.companyName || "").trim();
    const role = String(value.role || value.title || "").trim();
    if (!organization || !role) return false;
    if (!isLikelyOrganizationName(organization)) return false;
    if (organization.length > 40 || role.length > 32) return false;
    if (/[。；;]/.test(`${organization}${role}`)) return false;
    if (/新闻|报道|宣布|融资|发布|揭秘|之前|目前|新年|记者|文章|来源/.test(`${organization}${role}`)) return false;
    if (!/(CEO|CTO|CFO|COO|创始|合伙人|董事|总经理|负责人|教授|研究员|科学家|工程师|经理|顾问|实习|Partner|Founder|Professor|Scientist|Engineer|Director|Manager|Lead|Owner|Intern)/i.test(role)) return false;
    if (/[，,]/.test(organization) && organization.length > 18) return false;
    return !/^\d{4}年/.test(organization) && !/^\d+$/.test(role);
  }

  function isLikelyOrganizationName(value = "") {
    const text = String(value || "").trim();
    if (!text) return false;
    if (text.length > 40) return false;
    if (/[。；;!?！？]/.test(text)) return false;
    if (/^(新闻|报道|文章|来源|记者|摘要|标题|观点|成果)$/.test(text)) return false;
    if (/提出|发布|宣布|完成|获得|融资|上市|签约|合作|推出|认为|表示|称|显示|介绍|专访|揭秘|路线|阶段|演进|模型|系统/.test(text)) return false;
    if (/^\d{4}年/.test(text)) return false;
    return true;
  }

  const api = {
    createPersonFactWork,
    mergeRoleText,
    rolesEquivalent,
    isDisplayableWorkFact,
    isLikelyOrganizationName
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiPersonFactWork = api;
})(typeof window !== "undefined" ? window : globalThis);
