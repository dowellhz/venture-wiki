const assert = require("node:assert/strict");
const test = require("node:test");

const {
  buildTypePageCacheKey,
  create
} = require("../frontend/wiki-directory-page-cache.js");

test("industry directory cache separates content types at the same page", () => {
  const route = { type: "行业", page: 2, pageSize: 10 };

  assert.notEqual(
    buildTypePageCacheKey({ ...route, contentType: "research_report" }),
    buildTypePageCacheKey({ ...route, contentType: "paper_analysis" })
  );
});

test("industry directory cache does not return another content type page", () => {
  const cache = create();
  const route = { type: "行业", page: 2, pageSize: 10 };
  const paperPage = { currentPage: 2, totalPages: 4, pageEntries: [{ title: "论文第二页" }] };

  cache.setRemoteTypePage("行业", { ...route, contentType: "paper_analysis" }, paperPage);

  assert.equal(
    cache.getRemoteTypePage("行业", { ...route, contentType: "research_report" }, 10),
    null
  );
  assert.equal(
    cache.getRemoteTypePage("行业", { ...route, contentType: "paper_analysis" }, 10),
    paperPage
  );
});

test("company directory cache retains adjacent pages and expires stale entries", () => {
  let now = 1_000;
  const cache = create({ ttlMs: 500, maxSize: 3, now: () => now });
  const route = { type: "公司", layout: "list", pageSize: 15 };
  const page1 = { currentPage: 1, totalPages: 3, pageEntries: [{ title: "第一页" }] };
  const page2 = { currentPage: 2, totalPages: 3, pageEntries: [{ title: "第二页" }] };

  cache.setRemoteCompanyPage({ ...route, page: 1 }, page1);
  cache.setRemoteCompanyPage({ ...route, page: 2 }, page2);

  assert.equal(cache.getRemoteCompanyPage({ ...route, page: 1 }, 15), page1);
  assert.equal(cache.getRemoteCompanyPage({ ...route, page: 2 }, 15), page2);
  now += 501;
  assert.equal(cache.getRemoteCompanyPage({ ...route, page: 1 }, 15), null);
  assert.equal(cache.getRemoteCompanyPage({ ...route, page: 2 }, 15), null);
});
