const assert = require("node:assert/strict");
const test = require("node:test");
const { JSDOM } = require("jsdom");
const {
  createCompanyDirectoryController
} = require("./helpers/company-directory-controller-fixture.js");

test("company directory page controller hydrates person directory through the remote generic route", async () => {
  const dom = new JSDOM(`
    <input id="globalSearch" />
    <div id="entryDetail">
      <header class="directory-head">stable head</header>
      <div class="company-list-meta">old person meta</div>
      <div class="company-list-report" aria-label="人物列表">old person rows</div>
      <nav class="company-pagination">old person pages</nav>
    </div>
    <div id="entryTrace">trace</div>
  `);
  let routeRendered = false;
  const remotePages = [];
  const controller = createCompanyDirectoryController(dom, {
    wikiDirectoryViewModel: {
      getTypeDirectoryRouteState: () => ({ type: "人物", page: 1, pageSize: 10 }),
      setRemoteTypePage: (_type, _route, page) => remotePages.push(page)
    },
    wikiDirectoryClient: {
      fetchEntries: async () => ({
        entries: [{ id: "person_1", title: "张三", type: "人物" }],
        total: 1,
        currentPage: 1,
        totalPages: 1
      })
    },
    renderWikiRoute: () => { routeRendered = true; },
    renderTypeDirectory: (type) => `
      <article>
        <header class="directory-head">new ${type} head</header>
        <div class="company-list-meta">new person meta</div>
        <div class="company-list-report" aria-label="人物列表">${remotePages.length ? remotePages[0].pageEntries[0].title : "正在加载人物"}</div>
        <nav class="company-pagination">new person pages</nav>
      </article>
    `,
    getWikiDirectoryType: () => "人物"
  });

  const rendered = await controller.renderDirectoryPageRoute();

  assert.equal(rendered, true);
  assert.equal(routeRendered, false);
  assert.equal(dom.window.document.querySelector(".directory-head").textContent, "stable head");
  assert.equal(dom.window.document.querySelector(".company-list-meta").textContent, "new person meta");
  assert.equal(dom.window.document.querySelector(".company-list-report").textContent, "张三");
  assert.equal(dom.window.document.querySelector(".company-pagination").textContent, "new person pages");
});

test("company directory page controller hydrates generic directory pages from remote", async () => {
  const dom = new JSDOM(`
    <input id="globalSearch" />
    <div id="entryDetail">
      <header class="directory-head">stable head</header>
      <div class="company-list-meta">old brief meta</div>
      <div class="company-list-report" aria-label="速递列表">old brief rows</div>
      <nav class="company-pagination">old brief pages</nav>
    </div>
    <div id="entryTrace">trace</div>
  `);
  const remotePages = [];
  let renderedWithRemote = false;
  const controller = createCompanyDirectoryController(dom, {
    wikiDirectoryViewModel: {
      getTypeDirectoryRouteState: () => ({ type: "速递", page: 1, pageSize: 10 }),
      setRemoteTypePage: (_type, _route, page) => remotePages.push(page)
    },
    wikiDirectoryClient: {
      fetchEntries: async () => ({
        entries: [
          { id: "brief_1", title: "速递一" },
          { id: "brief_2", title: "速递二" },
          { id: "brief_3", title: "速递三" }
        ],
        total: 3,
        currentPage: 1,
        totalPages: 1
      })
    },
    renderTypeDirectory: () => {
      renderedWithRemote = remotePages.length > 0;
      return `
        <article>
          <header class="directory-head">new 速递 head</header>
          <div class="company-list-meta">${renderedWithRemote ? "3 条" : "1 条"}</div>
          <div class="company-list-report" aria-label="速递列表">${renderedWithRemote ? "速递一 速递二 速递三" : "速递一"}</div>
          <nav class="company-pagination">new brief pages</nav>
        </article>
      `;
    },
    getWikiDirectoryType: () => "速递"
  });

  const rendered = await controller.renderTypePageRoute("速递");

  assert.equal(rendered, true);
  assert.equal(remotePages[0].pageEntries.length, 3);
  assert.equal(renderedWithRemote, true);
  assert.match(dom.window.document.querySelector(".company-list-report").textContent, /速递三/);
});

test("company directory page controller keeps generic directory stable before remote hydration", async () => {
  const dom = new JSDOM(`
    <input id="globalSearch" />
    <div id="entryDetail">
      <header class="directory-head">stable head</header>
      <div class="company-list-meta">共 0 个条目</div>
      <div class="company-list-report" aria-label="速递列表"><div class="empty">该目录下暂无条目</div></div>
      <nav class="company-pagination"></nav>
    </div>
    <div id="entryTrace">trace</div>
  `);
  let resolveFetch;
  let hasRemotePage = false;
  const fetchPromise = new Promise((resolve) => { resolveFetch = resolve; });
  const controller = createCompanyDirectoryController(dom, {
    wikiDirectoryViewModel: {
      getTypeDirectoryRouteState: () => ({ type: "速递", page: 1, pageSize: 10 }),
      setRemoteTypePage: () => { hasRemotePage = true; }
    },
    wikiDirectoryClient: { fetchEntries: () => fetchPromise },
    renderTypeDirectory: (_type, options = {}) => options.typePageState?.status === "loading" ? `
      <article>
        <header class="directory-head">new 速递 head</header>
        <div class="company-list-meta"></div>
        <div class="company-list-report" aria-label="速递列表"><div class="loading-state">正在加载速递条目...</div></div>
        <nav class="company-pagination"></nav>
      </article>
    ` : hasRemotePage ? `
      <article>
        <header class="directory-head">new 速递 head</header>
        <div class="company-list-meta">共 1 个条目</div>
        <div class="company-list-report" aria-label="速递列表"><button>中美对照</button></div>
        <nav class="company-pagination"></nav>
      </article>
    ` : `
      <article>
        <header class="directory-head">new 速递 head</header>
        <div class="company-list-meta">共 0 个条目</div>
        <div class="company-list-report" aria-label="速递列表"><div class="empty">该目录下暂无条目</div></div>
        <nav class="company-pagination"></nav>
      </article>
    `,
    getWikiDirectoryType: () => "速递"
  });

  const renderPromise = controller.renderTypePageRoute("速递");
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.match(dom.window.document.querySelector(".company-list-report").textContent, /正在加载速递条目/);
  assert.doesNotMatch(dom.window.document.querySelector(".company-list-report").textContent, /该目录下暂无条目/);
  resolveFetch({ entries: [{ id: "brief_1", title: "中美对照" }], total: 1, currentPage: 1, totalPages: 1 });
  await renderPromise;
  assert.match(dom.window.document.querySelector(".company-list-report").textContent, /中美对照/);
});

test("company directory page controller shows industry loading before remote hydration", async () => {
  const dom = new JSDOM(`
    <input id="globalSearch" />
    <div id="entryDetail">
      <header class="directory-head">stable head</header>
      <div class="industry-content-type-grid">
        <button data-industry-content-type="research_report"><strong>0</strong></button>
        <button data-industry-content-type="paper_analysis"><strong>0</strong></button>
      </div>
      <div class="company-list-meta">共 0 个条目</div>
      <div class="company-list-report" aria-label="行业条目列表"><div class="empty">该目录下暂无条目</div></div>
      <nav class="company-pagination"></nav>
    </div>
    <div id="entryTrace">trace</div>
  `);
  let resolveFetch;
  const fetchPromise = new Promise((resolve) => { resolveFetch = resolve; });
  const controller = createCompanyDirectoryController(dom, {
    wikiDirectoryViewModel: {
      getTypeDirectory: () => ({ entries: [] }),
      getTypeDirectoryRouteState: () => ({ type: "行业", page: 1, pageSize: 10 }),
      setRemoteTypePage: () => {}
    },
    wikiDirectoryClient: { fetchEntries: () => fetchPromise },
    renderTypeDirectory: (_type, options = {}) => options.typePageState?.status === "loading" ? `
      <article>
        <header class="directory-head">new 行业 head</header>
        <div class="company-list-meta"></div>
        <div class="company-list-report" aria-label="行业条目列表"><div class="loading-state">正在加载行业条目...</div></div>
        <nav class="company-pagination"></nav>
      </article>
    ` : `
      <article>
        <header class="directory-head">new 行业 head</header>
        <div class="company-list-meta">共 1 个条目</div>
        <div class="company-list-report" aria-label="行业条目列表"><button>MDA</button></div>
        <nav class="company-pagination"></nav>
      </article>
    `,
    getWikiDirectoryType: () => "行业"
  });

  const renderPromise = controller.renderTypePageRoute("行业");
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.match(dom.window.document.querySelector(".company-list-report").textContent, /正在加载行业条目/);
  assert.doesNotMatch(dom.window.document.querySelector(".company-list-report").textContent, /该目录下暂无条目/);
  resolveFetch({
    entries: [{ id: "industry_1", title: "MDA" }],
    total: 1,
    currentPage: 1,
    totalPages: 1,
    contentTypeCounts: { research_report: 7, paper_analysis: 3 }
  });
  await renderPromise;
  assert.match(dom.window.document.querySelector(".company-list-report").textContent, /MDA/);
  assert.equal(dom.window.document.querySelector('[data-industry-content-type="research_report"] strong').textContent, "7");
  assert.equal(dom.window.document.querySelector('[data-industry-content-type="paper_analysis"] strong').textContent, "3");
});

test("company directory page controller refreshes industry chrome when content type changes", async () => {
  const dom = new JSDOM(`
    <div id="entryDetail">
      <header class="directory-head"><p class="summary">论文解读共 0 个条目</p></header>
      <div class="industry-content-type-grid">
        <button class="directory-card active" data-industry-content-type="paper_analysis">论文解读</button>
        <button class="directory-card" data-industry-content-type="prospectus_analysis">招股书解读</button>
      </div>
      <div class="company-list-meta">共 0 个条目</div>
      <div class="company-list-report" aria-label="行业条目列表">旧论文列表</div>
      <nav class="company-pagination"></nav>
    </div>
    <div id="entryTrace"></div>
  `);
  let resolveFetch;
  const fetchPromise = new Promise((resolve) => { resolveFetch = resolve; });
  let remotePage = null;
  const renderIndustry = (state) => `
    <article>
      <header class="directory-head"><p class="summary">招股书解读共 ${state?.page?.total || 0} 个条目</p></header>
      <div class="industry-content-type-grid">
        <button class="directory-card" data-industry-content-type="paper_analysis">论文解读</button>
        <button class="directory-card active" data-industry-content-type="prospectus_analysis">招股书解读</button>
      </div>
      <div class="company-list-meta">共 ${state?.page?.total || 0} 个条目</div>
      <div class="company-list-report" aria-label="行业条目列表">${state?.page?.pageEntries?.[0]?.title || "正在加载招股书解读"}</div>
      <nav class="company-pagination"></nav>
    </article>
  `;
  const controller = createCompanyDirectoryController(dom, {
    wikiDirectoryViewModel: {
      getTypeDirectory: () => ({ entries: [] }),
      getTypeDirectoryRouteState: () => ({
        type: "行业",
        page: 1,
        pageSize: 10,
        contentType: "prospectus_analysis"
      }),
      setRemoteTypePage: (_type, _route, page) => { remotePage = page; }
    },
    wikiDirectoryClient: { fetchEntries: () => fetchPromise },
    renderTypeDirectory: (_type, options = {}) => renderIndustry(options.typePageState || (remotePage ? { page: remotePage } : null)),
    getWikiDirectoryType: () => "行业"
  });

  const renderPromise = controller.renderTypePageRoute("行业");
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.match(dom.window.document.querySelector(".directory-head").textContent, /招股书解读/);
  assert.equal(dom.window.document.querySelector('[data-industry-content-type="paper_analysis"]').classList.contains("active"), false);
  assert.equal(dom.window.document.querySelector('[data-industry-content-type="prospectus_analysis"]').classList.contains("active"), true);
  assert.match(dom.window.document.querySelector(".company-list-report").textContent, /正在加载招股书解读/);

  resolveFetch({
    entries: [{ id: "prospectus_1", title: "中际旭创招股书解读" }],
    total: 1,
    currentPage: 1,
    totalPages: 1
  });
  assert.equal(await renderPromise, true);
  assert.match(dom.window.document.querySelector(".company-list-report").textContent, /中际旭创招股书解读/);
});
