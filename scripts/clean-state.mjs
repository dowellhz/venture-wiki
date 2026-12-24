import { readFile, writeFile } from "node:fs/promises";

const statePath = new URL("../data/state.json", import.meta.url);
const state = JSON.parse(await readFile(statePath, "utf-8"));
const companyTemplate = ["公司简介", "CEO", "创始团队", "核心业务", "商业模式", "融资历史", "财务与经营数据", "行业地位", "竞争对手", "近期动态", "风险与问题", "观点"];
const noEvidenceText = "当前来源未找到相关可确认信息，需补充材料或人工核验。";

function decodeHtmlEntitiesDeep(text) {
  let value = String(text || "");
  for (let index = 0; index < 3; index += 1) {
    const next = value
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, "\"")
      .replace(/&#39;/g, "'");
    if (next === value) break;
    value = next;
  }
  return value;
}

function cleanText(value, singleLine = false) {
  const cleaned = decodeHtmlEntitiesDeep(value)
    .replace(/\\([_+\-.])/g, "$1")
    .replace(/\\n/g, "\n")
    .replace(/\r\n?/g, "\n")
    .replace(/<\s*br\s*\/?\s*>/gi, "\n")
    .replace(/<\/\s*p\s*>/gi, "\n\n")
    .replace(/<\s*p[^>]*>/gi, "")
    .replace(/!\[[^\]]*]\([^)]+\)/g, "")
    .replace(/\[[^\]]*]\(\s*https?:\/\/internal-api-drive-stream[^)]*\)/gi, "")
    .replace(/\b(?:code|token|state|session|auth|access_token|refresh_token)=[A-Za-z0-9._~+/=-]{24,}\)?/gi, " ")
    .replace(/\b[A-Za-z0-9+/]{80,}={0,2}\b/g, " ")
    .replace(/[?&](?:code|token|state|session|auth|access_token|refresh_token)=[^\s)]+/gi, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return singleLine ? cleaned.replace(/\s*\n+\s*/g, " ") : cleaned;
}

function cleanCompanyIntro(value, title = "") {
  const lines = cleanText(value)
    .split(/\n+/)
    .map((line) => cleanCompanyIntroLine(line, title))
    .filter(Boolean)
    .filter((line) => !isIntroNoise(line));
  const sentences = (lines.join(" ").match(/[^。！？!?；;]+[。！？!?；;]?/g) || [])
    .map((line) => cleanCompanyIntroLine(line, title))
    .filter(Boolean)
    .filter((line) => !isIntroNoise(line));
  const paragraphs = [];
  let current = "";
  for (const sentence of sentences) {
    const next = `${current}${sentence}`.trim();
    if (current && next.length > 420) {
      paragraphs.push(current.trim());
      current = sentence;
    } else {
      current = next;
    }
  }
  if (current.trim()) paragraphs.push(current.trim());
  return paragraphs.join("\n\n");
}

function cleanCompanyIntroLine(value, title = "") {
  const titlePrefix = title ? new RegExp(`^${escapeRegExp(title)}[：:]\\s*`) : null;
  let line = String(value || "")
    .replace(/^#{1,6}\s*/, "")
    .replace(/^[-*]\s*/, "")
    .replace(/^>\s*/, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*+/g, "")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)]\(([^)]+)\)/g, "$1")
    .replace(/^\d{2}:\d{2}\s*/, "")
    .replace(/\s+/g, " ")
    .trim();
  if (titlePrefix) line = line.replace(titlePrefix, "");
  return line;
}

function isIntroNoise(line) {
  return !line ||
    /^录音主题[:：]/.test(line) ||
    /^录音时间[:：]/.test(line) ||
    /^上传时间[:：]/.test(line) ||
    /^智能纪要由 AI 生成/.test(line) ||
    /^总结$/.test(line) ||
    /^公司介绍$/.test(line) ||
    /^产品介绍与优势$/.test(line) ||
    /^技术与市场相关讨论$/.test(line) ||
    /^技术层面$/.test(line) ||
    /^市场层面$/.test(line) ||
    /^>$/.test(line) ||
    /^https?:\/\//.test(line) ||
    /^\[\d{2}:\d{2}]/.test(line);
}

function escapeRegExp(value) {
  return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

for (const entry of state.entries || []) {
  entry.title = cleanText(entry.title, true);
  entry.summary = cleanText(entry.summary, true);
  entry.companyIntro = cleanCompanyIntro(entry.companyIntro, entry.title) || cleanText(entry.companyIntro);
  for (const key of Object.keys(entry.sections || {})) entry.sections[key] = cleanText(entry.sections[key]);
  if (entry.type === "公司") entry.sections = normalizeCompanySections(entry);
  for (const item of entry.timeline || []) item.text = cleanText(item.text, true);
  for (const version of entry.versions || []) version.reason = cleanText(version.reason, true);
}

for (const draft of state.drafts || []) {
  draft.title = cleanText(draft.title, true);
  draft.summary = cleanText(draft.summary, true);
  draft.companyIntro = cleanCompanyIntro(draft.companyIntro, draft.title) || cleanText(draft.companyIntro);
  for (const key of Object.keys(draft.sections || {})) draft.sections[key] = cleanText(draft.sections[key]);
  if (draft.type === "公司") draft.sections = normalizeCompanySections(draft);
}

for (const source of state.sources || []) {
  source.title = cleanText(source.title, true);
  source.summary = cleanText(source.summary, true);
  source.parsedText = cleanText(source.parsedText);
  for (const page of source.publicPages || []) {
    page.title = cleanText(page.title, true);
    page.rawText = cleanText(page.rawText);
  }
}

await writeFile(statePath, `${JSON.stringify(state, null, 2)}\n`);

function normalizeCompanySections(item) {
  const sections = item.sections || {};
  const text = [
    item.summary || "",
    item.companyIntro || "",
    ...Object.entries(sections).filter(([key]) => key !== "CEO" && key !== "创始团队").map(([, value]) => value || "")
  ].join("\n");
  return Object.fromEntries(companyTemplate.map((name) => {
    if (name === "CEO") return [name, cleanText(sections[name] || extractSentences(text, ["CEO", "首席执行官", "总经理", "负责人", "创始人兼CEO", "创始人兼 CEO", "担任CEO", "担任 CEO"], ["CFO", "COO", "CTO", "VP"])) || noEvidenceText];
    if (name === "创始团队") return [name, cleanText(sections[name] || extractSentences(text, ["创始人", "联合创始人", "创始团队", "核心团队", "高管", "CFO", "COO", "CTO", "VP", "团队成员", "团队背景", "清华", "复旦", "实验室", "教授", "product lead", "tech lead"])) || noEvidenceText];
    return [name, cleanText(sections[name] || "") || noEvidenceText];
  }));
}

function extractSentences(text, include, exclude = []) {
  const hits = (String(text || "").match(/[^。！？!?；;]+[。！？!?；;]?/g) || [])
    .map((sentence) => cleanText(sentence, true))
    .filter((sentence) => include.some((word) => sentence.toLowerCase().includes(word.toLowerCase())))
    .filter((sentence) => !exclude.some((word) => sentence.toLowerCase().includes(word.toLowerCase())));
  return Array.from(new Set(hits)).slice(0, 6).join(" ");
}
