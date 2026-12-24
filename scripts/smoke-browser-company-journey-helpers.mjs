import {
  evaluateCompanyDetailApiSections,
  pickCompanyDetailSectionsCandidate
} from "./smoke-company-detail-sections.mjs";

export async function loginThroughUi(page, options = {}) {
  await page.goto(`${options.baseUrl}/?smoke=browser-company-journey`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => {
    if (document.querySelector("#authLoginForm")) return true;
    if (document.querySelector("#authOverlay")) return false;
    return Boolean(document.querySelector("#entryDetail") || document.querySelector("main"));
  }, null, { timeout: options.timeoutMs });
  const form = page.locator("#authLoginForm");
  const formVisible = await form.isVisible().catch(() => false);
  if (!formVisible) {
    await page.waitForFunction(() => !document.querySelector("#authOverlay"), null, { timeout: options.timeoutMs }).catch(() => {});
    return;
  }
  if (!options.username || !options.password) {
    throw new Error("browser journey smoke requires WIKI_SMOKE_USERNAME and WIKI_SMOKE_PASSWORD for UI login");
  }
  await page.fill("#authUsernameInput", options.username);
  await page.fill("#authPasswordInput", options.password);
  await Promise.all([
    page.waitForFunction(() => !document.querySelector("#authOverlay"), null, { timeout: options.timeoutMs }),
    page.locator("#authLoginForm button[type='submit']").click()
  ]);
}

export async function runCompanyJourney(page, options = {}) {
  if (options.journey === "directory") return runDirectoryCompanyJourney(page, options);
  const entry = await resolveTargetCompanyEntry(page, options);
  if (options.journey === "global-search") {
    const navigation = await openCompanyDetailThroughGlobalSearch(page, entry, options);
    return { entry, navigation };
  }
  const navigation = await openCompanyDetailThroughUi(page, entry, options);
  return { entry, navigation };
}

export async function captureCompanyDetailJourneySnapshot(page, navigation = {}) {
  return page.evaluate((nav) => {
    const root = document.querySelector("#entryDetail");
    const lead = document.querySelector("#entry-company-intro");
    const rootText = (root?.textContent || "").replace(/\s+/g, " ").trim();
    const url = new URL(location.href);
    return {
      href: location.href,
      loginCompleted: !document.querySelector("#authOverlay"),
      companyDirectoryVisited: Boolean(nav.companyDirectoryVisited),
      clickedEntryId: nav.clickedEntryId || "",
      clickedVia: nav.clickedVia || "",
      usedSearchFallback: Boolean(nav.usedSearchFallback),
      routeEntryId: url.searchParams.get("entry") || "",
      detailFound: Boolean(root),
      headings: Array.from((root || document).querySelectorAll(".wiki-section h3"))
        .map((node) => node.textContent.replace(/\s+/g, " ").trim())
        .filter(Boolean),
      leadText: (lead?.textContent || "").replace(/\s+/g, " ").trim(),
      pageText: rootText,
      loading: /正在加载详情|正在读取条目|正在加载公司列表|正在加载公司条目/.test(rootText),
      backendDisconnected: rootText.includes("后端未连接") || document.body.textContent.includes("后端未连接"),
      financialTableCount: Array.from((root || document).querySelectorAll(".wiki-section table.markdown-table")).length
    };
  }, navigation);
}

async function resolveTargetCompanyEntry(page, options = {}) {
  if (options.entryId) {
    const entry = await readEntryDetail(page, options.entryId);
    const check = evaluateCompanyDetailApiSections(entry, options);
    if (!check.ok) throw new Error(`target company entry is not suitable for browser journey smoke: ${check.failures.join("; ")}`);
    return entry;
  }
  const candidate = await pickCompanyDetailSectionsCandidate(createPageRequestContext(page), options);
  if (!candidate) throw new Error("no company detail journey candidate found; set WIKI_SMOKE_BROWSER_COMPANY_ENTRY_ID");
  return readEntryDetail(page, candidate.id);
}

async function openCompanyDetailThroughUi(page, entry = {}, options = {}) {
  await openCompanyDirectoryThroughUi(page, options);
  const listClick = await clickCompanyListRow(page, entry.id, options);
  if (listClick.clickedEntryId) return listClick;
  if (!options.allowSearchFallback) return listClick;
  const searchClick = await clickCompanySearchResult(page, entry, options);
  return { ...searchClick, usedSearchFallback: true };
}

async function runDirectoryCompanyJourney(page, options = {}) {
  await openCompanyDirectoryThroughUi(page, options);
  const entryId = await page.locator(".company-list-row[data-entry]").first().getAttribute("data-entry");
  if (!entryId) throw new Error("no visible company row found for directory company journey");
  const entry = await readEntryDetail(page, entryId);
  const check = evaluateCompanyDetailApiSections(entry, options);
  if (!check.ok) throw new Error(`visible company entry is not suitable for browser journey smoke: ${check.failures.join("; ")}`);
  const navigation = await clickCompanyListRow(page, entry.id, options);
  return { entry, navigation };
}

async function openCompanyDetailThroughGlobalSearch(page, entry = {}, options = {}) {
  await page.goto(`${options.baseUrl}/?view=wiki&smoke=browser-company-global-search-journey`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.querySelector("#authOverlay"), null, { timeout: options.timeoutMs }).catch(() => {});
  const navigation = await clickCompanySearchResult(page, entry, options);
  return { ...navigation, companyDirectoryVisited: false };
}

async function openCompanyDirectoryThroughUi(page, options = {}) {
  await page.goto(`${options.baseUrl}/?view=wiki&smoke=browser-company-journey`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.textContent.includes("后端未连接"), null, { timeout: options.timeoutMs }).catch(() => {});
  const companyCard = page.locator('[data-wiki-type="公司"]').first();
  if (await companyCard.isVisible({ timeout: 3000 }).catch(() => false)) {
    await companyCard.click();
  } else {
    await page.goto(`${options.baseUrl}/?view=wiki&type=${encodeURIComponent("公司")}&layout=list&smoke=browser-company-journey`, { waitUntil: "domcontentloaded" });
  }
  await ensureCompanyRowsVisible(page, options);
}

async function ensureCompanyRowsVisible(page, options = {}) {
  const row = page.locator(".company-list-row[data-entry]").first();
  if (await row.isVisible({ timeout: 5000 }).catch(() => false)) return;
  const listButton = page.locator("[data-company-directory-list], [data-company-directory-layout]").first();
  if (await listButton.isVisible({ timeout: 1000 }).catch(() => false)) await listButton.click();
  await page.waitForFunction(() => {
    const root = document.querySelector("#entryDetail") || document.body;
    const text = (root?.textContent || "").replace(/\s+/g, " ").trim();
    return document.querySelector(".company-list-row[data-entry]") && !/正在加载公司列表|正在加载公司条目/.test(text);
  }, null, { timeout: options.timeoutMs });
}

async function clickCompanyListRow(page, targetEntryId = "", options = {}) {
  const rowIndex = await page.evaluate((entryId) => {
    const rows = Array.from(document.querySelectorAll(".company-list-row[data-entry]"));
    if (!rows.length) return -1;
    return rows.findIndex((row) => row.dataset.entry === entryId);
  }, targetEntryId);
  if (rowIndex < 0) return { clickedEntryId: "", clickedVia: "company-list", companyDirectoryVisited: true };
  const row = page.locator(".company-list-row[data-entry]").nth(rowIndex);
  const clickedEntryId = await row.getAttribute("data-entry");
  await row.click();
  await waitForCompanyDetail(page, targetEntryId || clickedEntryId, options);
  return { clickedEntryId, clickedVia: "company-list", companyDirectoryVisited: true };
}

async function clickCompanySearchResult(page, entry = {}, options = {}) {
  await page.click("#globalSearch");
  await page.fill("#globalSearch", entry.title || entry.id);
  await page.press("#globalSearch", "Enter");
  await page.waitForFunction((entryId) => {
    const results = Array.from(document.querySelectorAll("[data-search-entry]"));
    return results.some((node) => node.dataset.searchEntry === entryId);
  }, entry.id, { timeout: options.timeoutMs });
  const resultIndex = await page.evaluate((entryId) => {
    return Array.from(document.querySelectorAll("[data-search-entry]")).findIndex((node) => node.dataset.searchEntry === entryId);
  }, entry.id);
  const result = page.locator("[data-search-entry]").nth(resultIndex);
  const clickedEntryId = await result.getAttribute("data-search-entry");
  await result.click();
  await waitForCompanyDetail(page, entry.id, options);
  return { clickedEntryId, clickedVia: "global-search", companyDirectoryVisited: true };
}

async function waitForCompanyDetail(page, entryId = "", options = {}) {
  await page.waitForFunction((id) => {
    const root = document.querySelector("#entryDetail") || document.body;
    const text = (root?.textContent || "").replace(/\s+/g, " ").trim();
    const urlEntry = new URL(location.href).searchParams.get("entry") || "";
    return text.length > 0 && urlEntry === id && !/正在加载详情|正在读取条目|正在加载公司列表|正在加载公司条目/.test(text);
  }, entryId, { timeout: options.timeoutMs });
}

async function readEntryDetail(page, entryId) {
  const response = await pageRequestGet(page, `/api/entries/detail?entryId=${encodeURIComponent(entryId)}`);
  assertAuthorizedResponse(response, `entry detail ${entryId}`);
  const payload = await response.json().catch(() => null);
  if (!response.ok() || !payload?.ok || !payload.entry) {
    throw new Error(`entry detail failed for ${entryId}: ${response.status()} ${JSON.stringify(payload || {})}`);
  }
  return payload.entry;
}

function createPageRequestContext(page) {
  return {
    request: {
      get: (route) => pageRequestGet(page, route)
    }
  };
}

async function pageRequestGet(page, route) {
  const result = await page.evaluate(async (requestRoute) => {
    const response = await fetch(requestRoute, { credentials: "same-origin" });
    const text = await response.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return {
      ok: response.ok,
      status: response.status,
      text,
      json
    };
  }, route);
  return {
    ok: () => result.ok,
    status: () => result.status,
    text: async () => result.text,
    json: async () => result.json
  };
}

function assertAuthorizedResponse(response, label = "request") {
  const status = typeof response?.status === "function" ? response.status() : 0;
  if (status !== 401 && status !== 403) return;
  const error = new Error(`${label} requires authentication; set WIKI_SMOKE_PASSWORD or pass --password`);
  error.code = "SMOKE_AUTH_REQUIRED";
  throw error;
}
