(function initWikiCompanyIntroFormatter(global) {
  function create(deps = {}) {
    const {
      normalizeDisplayText = defaultNormalizeDisplayText,
      restoreMarkdownBreaks = defaultRestoreMarkdownBreaks,
      isMarkdownTableLine = defaultIsMarkdownTableLine
    } = deps;

    function parseStructuredCompanyIntro(text) {
      const headings = "一句话简介|公司基本信息|创始团队|公司定位|产品与服务|技术与能力|商业模式|市场与行业|客户与案例|经营进展|融资与股东|融资信息";
      const protectedLinks = protectStructuredWebsiteLinks(restoreMarkdownBreaks(text));
      const normalized = restoreStructuredWebsiteLinks(normalizeDisplayText(protectedLinks.text), protectedLinks.links)
        .replace(new RegExp(`([。！？!?；;）)])(?=\\d{1,2}\\.\\s*(?:${headings})[:：]?)`, "g"), "$1\n")
        .replace(new RegExp(`\\s+(?=\\d{1,2}\\.\\s*(?:${headings})[:：]?)`, "g"), "\n")
        .replace(/^(一句话简介[:：])/m, "1. 一句话简介\n$1");
      const lines = normalized
        .split(/\n+/)
        .map((line) => line.trim())
        .filter(Boolean);
      const blocks = [];
      let current = null;
      for (const line of lines) {
        const heading = line.match(/^(\d{1,2})\.\s*(一句话简介|公司基本信息|创始团队|公司定位|产品与服务|技术与能力|商业模式|市场与行业|客户与案例|经营进展|融资与股东|融资信息)(?:(?:[:：]|\s+)(.*))?$/);
        if (heading) {
          if (current && current.fields.length) blocks.push(current);
          current = { heading: `${Number(heading[1])}. ${heading[2]}`, fields: [] };
          appendStructuredIntroText(current, heading[3] || "");
          continue;
        }
        if (!current) continue;
        appendStructuredIntroText(current, line);
      }
      if (current && current.fields.length) blocks.push(current);
      for (const block of blocks) {
        for (const field of block.fields) {
          field.value = dedupeStructuredIntroSentences(field.value);
        }
      }
      return blocks;
    }

    function dedupeStructuredIntroSentences(value = "") {
      const text = String(value || "").trim();
      const sentences = text.match(/[^。！？!?；;]+[。！？!?；;]?/g) || [];
      if (sentences.length < 2) return text;
      const seen = new Set();
      return sentences.filter((sentence) => {
        const key = sentence.trim().replace(/[^\u4e00-\u9fa5A-Za-z0-9]+/g, "").toLowerCase();
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
      }).join("").trim();
    }

    function appendStructuredIntroText(block, text) {
      const value = String(text || "").trim();
      if (!value) return;
      if (isEmptyStructuredFieldLabel(value)) return;
      if (isMarkdownTableLine(value)) {
        if (!block.fields.length) block.fields.push({ label: "内容", value });
        else block.fields[block.fields.length - 1].value = `${block.fields[block.fields.length - 1].value}\n${value}`.trim();
        return;
      }
      if (/^\d{1,2}[.)、．]\s*[\u4e00-\u9fa5A-Za-z]/.test(value)) {
        const lastField = block.fields.at(-1);
        if (lastField?.label === "内容") lastField.value = `${lastField.value}\n${value}`.trim();
        else block.fields.push({ label: "内容", value });
        return;
      }
      const fields = isFounderTeamBlock(block) ? [] : splitStructuredIntroFields(value);
      if (fields.length) {
        block.fields.push(...fields);
        return;
      }
      if (block.fields.length) {
        block.fields[block.fields.length - 1].value = `${block.fields[block.fields.length - 1].value} ${value}`.trim();
      } else {
        block.fields.push({ label: "内容", value });
      }
    }

    function splitStructuredIntroFields(text) {
      const value = String(text || "").trim();
      if (!value) return [];
      const labelPattern = STRUCTURED_INTRO_FIELD_LABELS
        .map((label) => label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
        .join("|");
      const pattern = new RegExp(`(^|[；;。]\\s*|\\s+)(${labelPattern})[:：]`, "g");
      const matches = Array.from(value.matchAll(pattern));
      if (!matches.length) {
        const simple = value.match(/^([^：:]{2,18})[:：]\s*(.+)$/);
        return simple ? [{ label: simple[1].trim(), value: simple[2].trim() }] : [];
      }
      return matches.map((match, index) => {
        const start = match.index + match[0].length;
        const end = index + 1 < matches.length ? matches[index + 1].index : value.length;
        const rawValue = value.slice(start, end).replace(/[；;。]\s*$/, "").trim();
        return { label: match[2].trim(), value: rawValue };
      }).filter((field) => field.value && !isMissingDisplayField(field.value));
    }

    function isFounderTeamBlock(block = {}) {
      return /(?:^|\s)创始团队$/.test(String(block.heading || "").trim());
    }

    return {
      parseStructuredCompanyIntro,
      appendStructuredIntroText,
      dedupeStructuredIntroSentences,
      splitStructuredIntroFields
    };
  }

  const STRUCTURED_INTRO_FIELD_LABELS = [
    "一句话简介",
    "公司名称",
    "成立时间",
    "总部地点",
    "所属行业",
    "公司阶段",
    "官网 / 产品链接",
    "官网/产品链接",
    "官网",
    "产品链接",
    "创始人背景",
    "核心团队背景",
    "团队能力特点",
    "目标客户",
    "核心场景",
    "解决的问题",
    "公司愿景",
    "核心产品",
    "产品功能",
    "使用场景",
    "产品形态",
    "核心技术",
    "数据能力",
    "研发能力",
    "关键壁垒",
    "收入来源",
    "定价方式",
    "销售模式",
    "交付方式",
    "所属赛道",
    "市场规模",
    "行业趋势",
    "主要竞品",
    "目标客户类型",
    "代表客户",
    "典型案例",
    "客户反馈",
    "收入情况",
    "用户 / 客户数量",
    "用户/客户数量",
    "增长数据",
    "重要里程碑",
    "融资历史",
    "主要投资方",
    "当前轮次",
    "估值情况"
  ];

  function protectStructuredWebsiteLinks(value = "") {
    const links = [];
    const text = String(value || "").replace(
      /(?:官网\s*\/\s*产品链接|官网\/产品链接|官网|产品链接)[:：][^\n。；;]*/gi,
      (field) => field.replace(/https?:\/\/[^\s。；;]+/gi, (link) => {
        const token = `WIKI_STRUCTURED_URL_${links.length}_TOKEN`;
        links.push(link);
        return token;
      })
    );
    return { text, links };
  }

  function restoreStructuredWebsiteLinks(value = "", links = []) {
    return links.reduce(
      (text, link, index) => text.split(`WIKI_STRUCTURED_URL_${index}_TOKEN`).join(link),
      String(value || "")
    );
  }

  function isEmptyStructuredFieldLabel(value = "") {
    const labelPattern = STRUCTURED_INTRO_FIELD_LABELS
      .map((label) => label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("|");
    return new RegExp(`^(?:${labelPattern})[:：]\\s*$`).test(String(value || "").trim());
  }

  function isMissingDisplayField(value) {
    return /^(暂无|无|无证据|未披露|未公开|未提供|待补充|不详|未知|N\/A|NA|None|null)[。.!！]?$/i.test(String(value || "").trim());
  }

  function defaultNormalizeDisplayText(value = "") {
    return String(value || "").trim();
  }

  function defaultRestoreMarkdownBreaks(value = "") {
    return String(value || "");
  }

  function defaultIsMarkdownTableLine(value = "") {
    return /^\s*\|.*\|\s*$/.test(String(value || ""));
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiCompanyIntroFormatter = api;
})(typeof window !== "undefined" ? window : globalThis);
