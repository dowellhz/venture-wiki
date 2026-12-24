export function createResearchGraphView({ documentRef = document, alertImpl = alert, openEntry } = {}) {
  function renderStatus(panel, text) {
    if (!panel) return;
    panel.replaceChildren();
    const status = documentRef.createElement("span");
    status.textContent = text;
    panel.appendChild(status);
  }

  function renderCandidates(container, payload = {}, actions = {}) {
    const candidates = Array.isArray(payload.candidates) ? payload.candidates : [];
    container.replaceChildren();
    if (!candidates.length) {
      const empty = documentRef.createElement("span");
      empty.textContent = "暂无候选知识关系";
      container.appendChild(empty);
      return;
    }
    const title = documentRef.createElement("div");
    title.className = "research-graph-candidates-title";
    const strong = documentRef.createElement("strong");
    strong.textContent = "候选知识关系";
    const note = documentRef.createElement("span");
    note.textContent = "基于企业分类和已有行业研究自动生成，待人工确认后进入正式知识库";
    title.append(strong, note);
    const list = documentRef.createElement("div");
    list.className = "research-graph-candidate-list";
    for (const candidate of candidates.slice(0, 12)) {
      list.appendChild(renderCandidate(candidate, actions));
    }
    container.append(title, list);
  }

  function renderCandidate(candidate = {}, actions = {}) {
    const item = documentRef.createElement("div");
    item.className = "research-graph-candidate";
    const header = documentRef.createElement("div");
    header.className = "research-graph-candidate-main";
    const relation = documentRef.createElement("strong");
    relation.textContent = `${candidate.from || ""} -> ${candidate.to || ""}`;
    const meta = documentRef.createElement("span");
    meta.textContent = `${candidate.relation || "related"} · ${(Number(candidate.weight || 0) * 100).toFixed(0)}%`;
    const confirm = documentRef.createElement("button");
    confirm.className = "ghost-button compact-button";
    confirm.type = "button";
    confirm.textContent = "确认";
    confirm.addEventListener("click", () => actions.confirm?.(confirm, candidate));
    const ignore = documentRef.createElement("button");
    ignore.className = "ghost-button compact-button";
    ignore.type = "button";
    ignore.textContent = "忽略";
    ignore.addEventListener("click", () => actions.ignore?.(ignore, candidate));
    header.append(relation, meta, confirm, ignore);
    const reason = documentRef.createElement("p");
    reason.textContent = candidate.reason || "";
    const reports = documentRef.createElement("div");
    reports.className = "research-graph-candidate-reports";
    for (const report of (candidate.evidenceReports || []).slice(0, 3)) {
      const button = documentRef.createElement("button");
      button.type = "button";
      button.dataset.entry = report.entryId || "";
      button.textContent = report.title || report.entryId || "相关报告";
      reports.appendChild(button);
    }
    item.append(header, reason);
    if (reports.childNodes.length) item.appendChild(reports);
    return item;
  }

  function setCandidateMutationPending(button, text) {
    const card = button.closest(".research-graph-candidate");
    const buttons = Array.from(card?.querySelectorAll("button") || [button]);
    const oldText = button.textContent;
    buttons.forEach((item) => { item.disabled = true; });
    button.textContent = text || "处理中";
    return {
      card,
      restore() {
        buttons.forEach((item) => { item.disabled = false; });
        button.textContent = oldText;
      },
      remove() {
        card?.remove();
      }
    };
  }

  function renderCandidateLoadError(container) {
    container.replaceChildren();
    const status = documentRef.createElement("span");
    status.textContent = "候选知识关系生成失败";
    container.appendChild(status);
  }

  function renderMutationError(errorPrefix, error) {
    alertImpl(`${errorPrefix || "处理失败"}：${error.message || String(error)}`);
  }

  function renderInspector(panel, data) {
    if (!panel) return;
    panel.replaceChildren();
    if (!data) {
      const empty = documentRef.createElement("span");
      empty.textContent = "点击节点查看详情";
      panel.appendChild(empty);
      return;
    }
    const header = documentRef.createElement("div");
    header.className = "research-graph-inspector-title";
    const type = documentRef.createElement("span");
    type.textContent = data.typeLabel || data.type || "节点";
    const title = documentRef.createElement("strong");
    title.textContent = data.fullLabel || data.label || "未命名节点";
    header.append(type, title);
    panel.appendChild(header);
    const actions = documentRef.createElement("div");
    actions.className = "research-graph-inspector-actions";
    appendInspectorActions(actions, data);
    if (actions.childNodes.length) panel.appendChild(actions);
  }

  function appendInspectorActions(actions, data = {}) {
    if (data.entryId) {
      const button = documentRef.createElement("button");
      button.className = "ghost-button compact-button";
      button.type = "button";
      button.textContent = "打开条目";
      button.addEventListener("click", () => openEntry?.(data.entryId));
      actions.appendChild(button);
    }
    if (["topic", "technology", "standard"].includes(data.type)) {
      const button = documentRef.createElement("button");
      button.className = "ghost-button compact-button";
      button.type = "button";
      button.textContent = "查看相关文章";
      button.dataset.researchGraphFilterType = data.type || "";
      button.dataset.researchGraphFilterKey = data.normalizedKey || "";
      button.dataset.researchGraphFilterLabel = data.fullLabel || data.label || "";
      actions.appendChild(button);
    }
    if (data.sourceId && data.archiveFile) {
      const button = documentRef.createElement("button");
      button.className = "ghost-button compact-button";
      button.type = "button";
      button.textContent = "查看归档";
      button.dataset.sourceArchiveSource = data.sourceId;
      button.dataset.sourceArchiveFile = data.archiveFile;
      button.dataset.sourceArchiveLabel = data.fullLabel || data.label || "引用来源";
      actions.appendChild(button);
    }
    if (data.url) {
      const link = documentRef.createElement("a");
      link.className = "ghost-button compact-button";
      link.href = data.url;
      link.target = "_blank";
      link.rel = "noreferrer";
      link.textContent = "打开来源";
      actions.appendChild(link);
    }
  }

  return {
    renderStatus,
    renderCandidates,
    renderCandidateLoadError,
    renderMutationError,
    setCandidateMutationPending,
    renderInspector
  };
}
