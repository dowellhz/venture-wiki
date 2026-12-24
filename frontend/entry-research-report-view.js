(function initWikiEntryResearchReportView(global) {
  function create(deps = {}) {
    const {
      escapeHtml = (value) => String(value || "")
    } = deps;

    function renderResearchGraphSection(entry, { status = "idle", graph = null } = {}) {
      if (status === "loading" && !graph) {
        return `
          <section class="wiki-section research-graph-section" id="entry-research-graph">
            <div class="section-title-row">
              <h3>相关研究</h3>
            </div>
            <p class="muted-text">正在加载研究关系...</p>
          </section>
        `;
      }
      if (status === "error") {
        return `
          <section class="wiki-section research-graph-section" id="entry-research-graph">
            <div class="section-title-row">
              <h3>相关研究</h3>
            </div>
            <p class="muted-text">研究关系加载失败。</p>
          </section>
        `;
      }
      if (!graph?.ok || !Array.isArray(graph.nodes) || !graph.nodes.length) return "";
      const nodes = graph.nodes || [];
      const groups = {
        topic: nodes.filter((node) => node.type === "topic"),
        company: nodes.filter((node) => node.type === "company"),
        technology: nodes.filter((node) => node.type === "technology"),
        standard: nodes.filter((node) => node.type === "standard"),
        source: nodes.filter((node) => node.type === "source"),
        metric: nodes.filter((node) => node.type === "metric"),
        pending_reference: nodes.filter((node) => node.type === "pending_reference")
      };
      const adjacentReports = (graph.adjacentReports || []).filter((node) => node.entryId && node.entryId !== entry.id);
      const hasContent = adjacentReports.length || Object.values(groups).some((items) => items.length);
      if (!hasContent) return "";
      const graphDomId = `research-graph-${entry.id}`;
      return `
        <section class="wiki-section research-graph-section" id="entry-research-graph">
          <div class="section-title-row">
            <h3>相关研究</h3>
          </div>
          <div class="research-graph-visual-wrap">
            <div class="research-graph-stage">
              <div class="research-graph-toolbar" aria-label="研究关系图谱工具">
                <button class="ghost-button compact-button" type="button" data-research-graph-fit="${escapeHtml(graphDomId)}">适应视图</button>
                <button class="ghost-button compact-button" type="button" data-research-graph-layout="${escapeHtml(graphDomId)}">重新布局</button>
              </div>
              <div class="research-graph-visual" data-research-graph-canvas="${escapeHtml(graphDomId)}" role="img" aria-label="研究关系图谱"></div>
              <div class="research-graph-inspector" data-research-graph-inspector="${escapeHtml(graphDomId)}">
                <span>点击节点查看详情</span>
              </div>
            </div>
            <div class="research-graph-legend">
              ${renderResearchGraphLegend(groups, adjacentReports)}
            </div>
          </div>
          <script type="application/json" data-research-graph-payload="${escapeHtml(graphDomId)}">${escapeJsonForHtml(graph)}</script>
          <div class="research-graph-grid">
            ${renderResearchGraphGroup("相关报告", adjacentReports, { kind: "report" })}
            ${renderResearchGraphGroup("主题", groups.topic)}
            ${renderResearchGraphGroup("公司", groups.company, { kind: "company" })}
            ${renderResearchGraphGroup("技术", groups.technology)}
            ${renderResearchGraphGroup("标准", groups.standard)}
            ${renderResearchGraphGroup("指标", groups.metric)}
            ${renderResearchGraphGroup("引用来源", groups.source, { kind: "source" })}
            ${renderResearchGraphGroup("待核验参考", groups.pending_reference, { kind: "pending" })}
          </div>
        </section>
      `;
    }

    function renderResearchExecutionSection(entry = {}) {
      const plan = entry.researchPlan;
      if (!plan || plan.engine !== "open_deep_research" || !plan.planning) return "";
      const planning = plan.planning || {};
      const questionCount = Array.isArray(planning.questions) ? planning.questions.length : Number(planning.questionCount || 0);
      const sectionCount = Array.isArray(planning.sections) ? planning.sections.length : Number(planning.sectionCount || 0);
      const queryGroupCount = Array.isArray(planning.queryGroups) ? planning.queryGroups.length : Number(planning.queryGroupCount || 0);
      const queryCoverage = plan.queryCoverage || {};
      const sectionCoverage = plan.sectionCoverage || {};
      const warnings = Array.isArray(plan.warnings) ? plan.warnings : [];
      const blockingReasons = Array.isArray(plan.blockingReasons) ? plan.blockingReasons : [];
      const modeLabel = (plan.planningMode || planning.status) === "fallback" ? "固定模板回退" : "AI 规划";
      const statusLabel = blockingReasons.length ? "存在阻断" : (warnings.length ? "已发布并保留提示" : "检查通过");
      return `
        <section class="wiki-section research-execution-section" id="entry-research-execution">
          <div class="section-title-row">
            <h3>研究执行</h3>
          </div>
          <div class="research-graph-legend">
            <span>${escapeHtml(modeLabel)}</span>
            <span>研究问题 ${escapeHtml(questionCount)}</span>
            <span>章节 ${escapeHtml(sectionCount)}</span>
            <span>查询组 ${escapeHtml(queryGroupCount)}</span>
            <span>研究调用 ${escapeHtml(Number(queryCoverage.completed || 0))}</span>
            <span>来源覆盖 ${escapeHtml(Number(sectionCoverage.covered || 0))}/${escapeHtml(Number(sectionCoverage.total || sectionCount))}</span>
            <span>${escapeHtml(statusLabel)}</span>
          </div>
          ${planning.objective ? `<p>${escapeHtml(planning.objective)}</p>` : ""}
          ${renderExecutionMessages("阻断原因", blockingReasons)}
          ${renderExecutionMessages("保留提示", warnings)}
        </section>
      `;
    }

    function renderExecutionMessages(title, messages = []) {
      if (!messages.length) return "";
      return `
        <details class="research-execution-messages"${title === "阻断原因" ? " open" : ""}>
          <summary>${escapeHtml(title)}（${escapeHtml(messages.length)}）</summary>
          <ul>${messages.slice(0, 8).map((message) => `<li>${escapeHtml(message)}</li>`).join("")}</ul>
        </details>
      `;
    }

    function renderResearchGraphLegend(groups = {}, adjacentReports = []) {
      const items = [
        ["相关报告", adjacentReports.length],
        ["主题", groups.topic?.length || 0],
        ["公司", groups.company?.length || 0],
        ["技术", groups.technology?.length || 0],
        ["标准", groups.standard?.length || 0],
        ["指标", groups.metric?.length || 0],
        ["来源", groups.source?.length || 0],
        ["待核验", groups.pending_reference?.length || 0]
      ].filter(([, count]) => count > 0);
      return items.map(([label, count]) => `<span>${escapeHtml(label)} ${escapeHtml(count)}</span>`).join("");
    }

    function renderResearchGraphGroup(title, nodes = [], options = {}) {
      const visible = (nodes || []).slice(0, options.kind === "pending" ? 8 : 12);
      if (!visible.length) return "";
      return `
        <div class="research-graph-group">
          <h4>${escapeHtml(title)} <span>${visible.length}</span></h4>
          <div class="research-graph-list">
            ${visible.map((node) => renderResearchGraphNode(node, options)).join("")}
          </div>
        </div>
      `;
    }

    function renderResearchGraphNode(node = {}, options = {}) {
      const label = node.label || node.normalizedKey || node.id || "未命名节点";
      if ((options.kind === "report" || options.kind === "company") && node.entryId) {
        return `<button class="research-graph-chip" type="button" data-entry="${escapeHtml(node.entryId)}">${escapeHtml(label)}</button>`;
      }
      if (options.kind === "source" && node.sourceId) {
        const url = node.data?.url || "";
        return `<span class="research-graph-chip source-chip" title="${escapeHtml(url || label)}">${escapeHtml(label)}</span>`;
      }
      return `<span class="research-graph-chip">${escapeHtml(label)}</span>`;
    }

    function escapeJsonForHtml(value) {
      return JSON.stringify(value || {})
        .replace(/</g, "\\u003c")
        .replace(/>/g, "\\u003e")
        .replace(/&/g, "\\u0026");
    }

    return {
      renderResearchExecutionSection,
      renderResearchGraphSection,
      renderResearchGraphLegend,
      renderResearchGraphGroup,
      renderResearchGraphNode,
      escapeJsonForHtml
    };
  }

  global.WikiEntryResearchReportView = { create };
})(window);
