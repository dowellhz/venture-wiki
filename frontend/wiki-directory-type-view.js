(function initWikiDirectoryTypeView(global) {
  const ingestStatusView = typeof module !== "undefined" && module.exports
    ? require("./directory-ingest-status-view.js")
    : global.WikiDirectoryIngestStatusView;
  const pagination = typeof module !== "undefined" && module.exports
    ? require("../shared/directory-pagination.js")
    : global.WikiDirectoryPagination;
  const { getDirectoryPageSize } = pagination;

  function create(deps = {}) {
    const {
      viewModel,
      escapeHtml = (value) => String(value || ""),
      renderBreadcrumb = () => "",
      navIcon = () => "",
      utilityIcon = () => "",
      formatEntryIngestTime = () => "",
      directoryListStateView,
      formatCompanyListMeta = () => "",
      renderCompanyPagination = () => "",
      renderCompanyDirectory = () => "",
      renderPersonDirectory = () => ""
    } = deps;

    function renderWikiHomeDirectory() {
      const directoryItems = viewModel.getHomeDirectoryItems();
      return `
        <article class="wiki-article directory-article">
          ${renderBreadcrumb([{ label: "知识目录" }])}
          <div class="directory-head">
            <div>
              <h2>知识目录</h2>
              <p class="summary">按条目类型浏览企业知识库。首页只展示目录，不直接展示具体条目。</p>
            </div>
          </div>
          <div class="directory-grid">
            ${directoryItems.map((item) => `
              <button class="directory-card" type="button" data-wiki-type="${escapeHtml(item.type)}" aria-label="进入${escapeHtml(item.type)}目录" title="进入${escapeHtml(item.type)}目录">
                <span>${navIcon(item.type)}</span>
                <span class="directory-card-title">${escapeHtml(item.type)}</span>
                <strong>${item.count}</strong>
              </button>
            `).join("")}
          </div>
        </article>
      `;
    }

    function renderTypeDirectory(type, options = {}) {
      if (type === "公司") return renderCompanyDirectory(options);
      if (type === "人物") return renderPersonDirectory(options);
      const directory = viewModel.getTypeDirectory(type);
      const { entries, totalCount = entries.length, graphFilter = null, contentType = "", contentCategories = [] } = directory;
      const pageState = options.typePageState || null;
      const page = pageState?.page ? pageState.page : fallbackTypePage(type, entries);
      const { pageEntries, currentPage, totalPages, total, pageSize } = page;
      const activeJobStatuses = readTypeActiveJobStatuses(type);
      const directoryCount = pageState?.page ? total : entries.length;
      const hasError = pageState?.status === "error" || pageState?.error;
      const isLoading = pageState?.status === "loading" && !pageState?.page;
      return `
        <article class="wiki-article directory-article${type === "速递" ? " directory-type-weekly" : ""}">
          ${renderBreadcrumb([{ label: "知识目录", action: "home" }, { label: type }])}
          <div class="directory-head">
            <div>
              <div class="directory-title-row">
                <h2>${escapeHtml(type)}</h2>
                ${renderTypeActiveJobStatus(activeJobStatuses, type)}
              </div>
              <p class="summary">${renderTypeDirectorySummary(type, directoryCount, totalCount, graphFilter, contentType, contentCategories)}</p>
              ${renderResearchGraphFilterNotice(graphFilter)}
              ${renderResearchGraphFilterSummary(graphFilter)}
            </div>
            <div class="directory-actions ${type === "速递" ? "weekly-financing-subscribe-actions" : ""}">
              ${type === "速递" ? `<div class="weekly-financing-subscribe-form"><input id="weeklyFinancingSubscribeEmailInput" type="email" placeholder="Email 地址" autocomplete="email" aria-label="速递订阅 Email 地址" /><button class="export-button" type="button" data-weekly-financing-subscribe>订阅</button></div>` : `<button class="export-button" type="button" data-add-entry-type="${escapeHtml(type)}" aria-label="${type === "行业" ? "增加研究报告" : `增加${escapeHtml(type)}条目`}">${utilityIcon("plus")}<span>${type === "行业" ? "研究报告" : `增加${escapeHtml(type)}`}</span></button>${type === "行业" ? `<button class="export-button" type="button" data-add-paper-analysis aria-label="增加论文解读">${utilityIcon("plus")}<span>论文解读</span></button><button class="export-button" type="button" data-add-prospectus-analysis aria-label="增加招股书解读">${utilityIcon("plus")}<span>招股书解读</span></button>` : ""}`}
            </div>
          </div>
          ${type === "行业" ? renderIndustryContentTypeCards(contentCategories, contentType, pageState?.page?.contentTypeCounts) : ""}
          ${hasError ? directoryListStateView.renderTypePageError(type) : (isLoading ? directoryListStateView.renderTypePageShell(type) : renderTypeEntryList(type, { directoryCount, pageEntries, currentPage, totalPages, total, pageSize }))}
          ${type === "行业" && directoryCount ? renderIndustryReportGraphSection() : ""}
        </article>
      `;
    }

    function fallbackTypePage(type, entries = []) {
      const pageSize = getDirectoryPageSize(type);
      return viewModel.paginateTypeEntries
        ? viewModel.paginateTypeEntries(entries, { pageSize })
        : { pageEntries: entries, currentPage: 1, totalPages: 1, total: entries.length, pageSize };
    }

    function renderTypeEntryList(type, page) {
      const { directoryCount, pageEntries, currentPage, totalPages, total, pageSize } = page;
      if (!directoryCount) return `<div class="empty">该目录下暂无条目</div>`;
      return `
        <div class="company-list-meta">${escapeHtml(formatCompanyListMeta(currentPage, pageSize, total, "条目"))}</div>
        <div class="company-list-report" data-directory-list-table data-directory-list-layout="standard" role="list" aria-label="${escapeHtml(type)}条目列表">
          <div data-directory-list-header aria-hidden="true"><span>标题</span><span>状态</span><span>类型</span><span>摘要</span><span>更新时间</span></div>
          ${pageEntries.map((entry) => `
            <button class="company-list-row directory-entry-row" type="button" data-directory-list-row data-entry="${escapeHtml(entry.id)}" aria-label="打开${escapeHtml(entry.title)}条目" title="打开${escapeHtml(entry.title)}条目">
              <strong>${escapeHtml(entry.title)}</strong>
              <span class="company-list-stage">${escapeHtml(entry.status || "已发布")}</span>
              <span class="company-list-category">${escapeHtml(entryTypeLabel(type, entry))}</span>
              <em>${escapeHtml(entry.summary || "暂无摘要")}</em>
              <time>${escapeHtml(formatEntryIngestTime(entry))}</time>
            </button>
          `).join("")}
        </div>
        ${renderCompanyPagination(currentPage, totalPages, "data-directory-page")}
      `;
    }

    function renderTypeDirectorySummary(type, count, totalCount, graphFilter, contentType = "", categories = []) {
      if (type === "行业" && graphFilter) {
        return `共 ${count} 个匹配条目，行业总数 ${totalCount} 个。点击条目进入详情页。`;
      }
      if (type === "行业" && contentType) {
        const selected = categories.find((item) => item.key === contentType);
        return `${selected?.label || "行业内容"}共 ${count} 个条目。点击上方卡片切换分类。`;
      }
      return `共 ${count} 个条目。点击条目进入详情页。`;
    }

    function renderIndustryContentTypeCards(categories = [], activeContentType = "", pageCounts = null) {
      return `
        <div class="yahoo-directory-grid industry-content-type-grid" role="group" aria-label="行业内容分类">
          ${categories.map((category) => {
            const active = category.key === activeContentType;
            return `
              <button class="directory-card yahoo-directory-card${active ? " active" : ""}" type="button" aria-pressed="${active}" data-industry-content-type="${escapeHtml(category.key)}" aria-label="查看${escapeHtml(category.label)}" title="查看${escapeHtml(category.label)}">
                <span class="directory-card-icon">${utilityIcon(["paper_analysis", "prospectus_analysis"].includes(category.key) ? "file" : "chart")}</span>
                <span class="directory-card-copy">
                  <span class="directory-card-title">${escapeHtml(category.label)}</span>
                  <em>${escapeHtml(category.description)}</em>
                </span>
                <strong>${Number(pageCounts?.[category.key] ?? category.count ?? 0)}</strong>
              </button>
            `;
          }).join("")}
        </div>
      `;
    }

    function entryTypeLabel(type, entry = {}) {
      if (type === "行业" && (entry.contentType === "paper_analysis" || entry.researchTemplate === "paper_analysis" || entry.researchPlan?.template === "paper_analysis" || entry.data?.contentType === "paper_analysis")) {
        return "论文解读";
      }
      if (type === "行业" && (entry.contentType === "prospectus_analysis" || entry.researchTemplate === "prospectus_analysis" || entry.researchPlan?.template === "prospectus_analysis" || entry.data?.contentType === "prospectus_analysis")) {
        return "招股书解读";
      }
      if (type === "行业" && entry.researchPlan?.templateLabel) return entry.researchPlan.templateLabel;
      return type;
    }

    function renderResearchGraphFilterNotice(graphFilter) {
      if (!graphFilter) return "";
      return `
        <div class="directory-filter-notice">
          <span>已筛选：${escapeHtml(graphFilter.label || graphFilter.key || "相关文章")}</span>
          <button class="ghost-button compact-button" type="button" data-clear-research-graph-filter="1">清除</button>
        </div>
      `;
    }

    function renderResearchGraphFilterSummary(filter) {
      if (!filter) return "";
      const label = filter.label || filter.key || "图谱节点";
      return `
        <div class="directory-filter-summary">
          <span>已按图谱节点筛选：${escapeHtml(label)}</span>
          <button class="ghost-button compact-button" type="button" data-clear-research-graph-filter>清除</button>
        </div>
      `;
    }

    function renderTypeActiveJobStatus(status, type = "") {
      const items = Array.isArray(status) ? status : (status ? [status] : []);
      if (items.length === 1 && (items[0].companyResearchGroupLabel || items[0].companyResearchGroupSummary)) {
        const item = items[0];
        const name = item.entryName ? `「${item.entryName}」` : "";
        const state = item.status === "queued" ? "排队中" : "分析中";
        const group = item.companyResearchGroupLabel ? ` · ${item.companyResearchGroupLabel}` : "";
        const summary = item.companyResearchGroupSummary ? ` ${item.companyResearchGroupSummary}` : "";
        return `
          <span class="directory-job-status ${escapeHtml(item.status || "")}" title="${escapeHtml(item.message || state)}">
            <span class="directory-job-status-dot" aria-hidden="true"></span>
            <span>${escapeHtml(`${name}${state}${group}${summary}`)}</span>
          </span>
        `;
      }
      return ingestStatusView.renderDirectoryIngestStatuses(
        items,
        escapeHtml,
        buildActiveJobStatusOptions(type, items)
      );
    }

    function buildActiveJobStatusOptions(type, items = []) {
      if (type !== "行业") return {};
      const jobTypes = new Set(items.map((item) => item.jobType).filter(Boolean));
      if (jobTypes.size === 1 && jobTypes.has("industry-paper-analysis")) {
        return {
          countNoun: "篇论文",
          summaryNoun: "篇论文",
          unnamedItemLabel: "未命名论文",
          menuAriaLabel: "正在分析的论文"
        };
      }
      if (jobTypes.size === 1 && jobTypes.has("industry-prospectus-analysis")) {
        return {
          countNoun: "份招股书",
          summaryNoun: "份招股书",
          unnamedItemLabel: "未命名招股书",
          menuAriaLabel: "正在分析的招股书"
        };
      }
      return {
        countNoun: "个研究任务",
        summaryNoun: "个研究任务",
        unnamedItemLabel: "未命名研究任务",
        menuAriaLabel: "正在执行的行业研究任务"
      };
    }

    function readTypeActiveJobStatuses(type) {
      if (typeof viewModel.getTypeActiveJobStatuses === "function") {
        return viewModel.getTypeActiveJobStatuses(type);
      }
      const status = viewModel.getTypeActiveJobStatus?.(type);
      return status ? [status] : [];
    }

    return {
      renderWikiHomeDirectory,
      renderTypeDirectory,
      renderTypeActiveJobStatus,
      renderIndustryReportGraphSection
    };
  }

  function renderIndustryReportGraphSection() {
    const graphDomId = "industry-report-relation-graph";
    return `
      <section class="directory-section industry-report-graph-section">
        <div class="section-subhead">
          <strong>文章关系图</strong>
        </div>
        <div class="research-graph-stage">
          <div class="research-graph-toolbar" aria-label="行业研究文章关系图工具">
            <button class="ghost-button compact-button active" type="button" data-research-graph-mode="${graphDomId}" data-research-graph-mode-value="strength">关联强度</button>
            <button class="ghost-button compact-button" type="button" data-research-graph-mode="${graphDomId}" data-research-graph-mode-value="time">更新时间</button>
            <button class="ghost-button compact-button" type="button" data-research-graph-mode="${graphDomId}" data-research-graph-mode-value="category">企业分类</button>
            <button class="ghost-button compact-button" type="button" data-research-graph-fit="${graphDomId}">适应视图</button>
            <button class="ghost-button compact-button" type="button" data-research-graph-layout="${graphDomId}">重新布局</button>
          </div>
          <div class="research-graph-visual industry-report-graph-visual" data-research-graph-canvas="${graphDomId}" data-research-graph-url="/api/research-graph/industry?limit=80&edgeLimit=160" role="img" aria-label="行业研究文章关系图"></div>
          <div class="research-graph-inspector" data-research-graph-inspector="${graphDomId}">
            <span>正在加载文章关系图...</span>
          </div>
        </div>
        <div class="research-graph-candidates" data-research-graph-candidates="/api/research-graph/knowledge-candidates?limit=12">
          <span>正在生成候选知识关系...</span>
        </div>
      </section>
    `;
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiDirectoryTypeView = api;
})(typeof window !== "undefined" ? window : globalThis);
