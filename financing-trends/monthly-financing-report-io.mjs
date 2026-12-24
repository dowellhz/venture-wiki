import { readFile, writeFile } from "node:fs/promises";

export function buildSummary(reportText = "", trendDigest = {}) {
  const explicit = String(trendDigest.summaryBullets?.[0] || "").trim();
  if (explicit) return explicit;
  const match = String(reportText || "").match(/^#\s*摘要\s*$([\s\S]*?)(?=^#\s+)/m);
  return String(match?.[1] || reportText || "")
    .replace(/^#+\s+.*$/gm, "")
    .replace(/\*\*/g, "")
    .replace(/\[[^\]]+\]\([^)]*\)/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
}

export async function linkReportCompanies(reportText = "", trendDigest = {}, storeInstance) {
  const links = new Map();
  for (const event of Array.isArray(trendDigest.allEvents) ? trendDigest.allEvents : []) {
    addCompanyLink(links, event.companyName || event.displayName, companyUrlForEvent(event));
    addCompanyLink(links, event.displayName, companyUrlForEvent(event));
  }
  await addStoreCompanyLinks(links, reportText, storeInstance);
  return applyCompanyLinks(reportText, links);
}

export function parseArgs(argv = []) {
  const result = {};
  for (const arg of argv) {
    if (!String(arg || "").startsWith("--")) continue;
    const body = String(arg).slice(2);
    const index = body.indexOf("=");
    if (index === -1) {
      result[toCamel(body)] = true;
      result[body] = true;
    } else {
      const key = body.slice(0, index);
      const value = body.slice(index + 1);
      result[toCamel(key)] = value;
      result[key] = value;
    }
  }
  return result;
}

export async function readText(filePath) {
  return readFile(filePath, "utf8").catch(() => "");
}

export async function readJson(filePath, fallback) {
  const text = await readText(filePath);
  if (!text.trim()) return fallback;
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

export async function writeJson(filePath, value) {
  await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

export function withoutReport(payload = {}) {
  const { report, sources, ...rest } = payload;
  return rest;
}

async function addStoreCompanyLinks(links, reportText, storeInstance) {
  const entries = await readStoreCompanyEntries(storeInstance);
  for (const entry of entries) {
    if (entry?.type !== "公司") continue;
    const name = String(entry.title || entry.companyName || "").trim();
    if (!name || !reportText.includes(name)) continue;
    addCompanyLink(links, name, wikiEntryUrl(entry.id));
  }
}

async function readStoreCompanyEntries(storeInstance) {
  if (typeof storeInstance?.readCompanyEntryRefs !== "function") return [];
  const entries = await storeInstance.readCompanyEntryRefs().catch(() => null);
  return Array.isArray(entries) ? entries : [];
}

function companyUrlForEvent(event = {}) {
  const id = String(event.radarEntryId || event.entryId || "").trim();
  return id ? wikiEntryUrl(id) : "";
}

function wikiEntryUrl(entryId = "") {
  return `/?view=wiki&entry=${encodeURIComponent(entryId)}&type=${encodeURIComponent("公司")}`;
}

function addCompanyLink(links, name = "", url = "") {
  const label = String(name || "").trim();
  const href = String(url || "").trim();
  if (!label || !href || label.length < 2) return;
  const key = label.toLowerCase();
  if (!links.has(key)) links.set(key, { name: label, url: href });
}

function applyCompanyLinks(reportText = "", links = new Map()) {
  const candidates = Array.from(links.values())
    .filter((item) => item.name && item.url)
    .sort((a, b) => b.name.length - a.name.length || a.name.localeCompare(b.name));
  if (!candidates.length) return reportText;
  return String(reportText || "").split("\n").map((line) => linkLineCompanies(line, candidates)).join("\n");
}

function linkLineCompanies(line = "", candidates = []) {
  const protectedParts = [];
  let text = String(line || "").replace(/`[^`]*`|\[[^\]]+\]\([^)]+\)|https?:\/\/\S+/g, (match) => {
    const token = `@@TREND_LINK_PROTECTED_${protectedParts.length}@@`;
    protectedParts.push(match);
    return token;
  });
  let linked = "";
  for (let index = 0; index < text.length;) {
    const match = findCompanyMatchAt(text, index, candidates);
    if (match) {
      linked += `[${match.name}](${match.url})`;
      index += match.name.length;
    } else {
      linked += text[index];
      index += 1;
    }
  }
  return linked.replace(/@@TREND_LINK_PROTECTED_(\d+)@@/g, (_, index) => protectedParts[Number(index)] || "");
}

function findCompanyMatchAt(text = "", index = 0, candidates = []) {
  for (const candidate of candidates) {
    const name = candidate.name || "";
    if (!name || !text.startsWith(name, index)) continue;
    if (!hasValidCompanyNameBoundary(text, index, name)) continue;
    return candidate;
  }
  return null;
}

function hasValidCompanyNameBoundary(text = "", index = 0, name = "") {
  const startsLatin = /^[A-Za-z0-9]/.test(name);
  const endsLatin = /[A-Za-z0-9]$/.test(name);
  if (startsLatin && index > 0 && /[A-Za-z0-9]/.test(text[index - 1] || "")) return false;
  const next = text[index + name.length] || "";
  if (endsLatin && /[A-Za-z0-9]/.test(next)) return false;
  return true;
}

function toCamel(value = "") {
  return String(value).replace(/-([a-z])/g, (_, char) => char.toUpperCase());
}
