import { createResearchGraphApiClient } from "./research-graph-api-client.js";
import { bindGraphControls, createResearchGraphCanvas } from "./research-graph-canvas.js";
import { createResearchGraphView } from "./research-graph-view.js";

const initialized = new WeakMap();
const payloadCache = new Map();
const candidateCache = new Map();
const apiClient = createResearchGraphApiClient();
const graphView = createResearchGraphView({ openEntry });
const logger = { warn: () => {} };

function initResearchGraphs(root = document) {
  const containers = Array.from(root.querySelectorAll?.("[data-research-graph-canvas]") || []);
  for (const container of containers) initResearchGraph(container);
  const candidateContainers = Array.from(root.querySelectorAll?.("[data-research-graph-candidates]") || []);
  for (const container of candidateContainers) initResearchGraphCandidates(container);
}

function initResearchGraph(container) {
  const payloadId = container.dataset.researchGraphCanvas || "";
  if (!payloadId || initialized.get(container) === payloadId) return;
  const payloadScript = document.querySelector(`[data-research-graph-payload="${cssEscape(payloadId)}"]`);
  const payload = payloadScript ? parsePayload(payloadScript.textContent || "") : null;
  if (!payload) {
    const url = container.dataset.researchGraphUrl || "";
    if (!url) return;
    initialized.set(container, payloadId);
    if (payloadCache.has(url)) {
      renderResearchGraph(container, payloadId, payloadCache.get(url));
      setGraphStatus(payloadId, payloadCache.get(url)?.edges?.length ? "点击节点查看详情" : "暂无可展示的文章关联");
      return;
    }
    loadResearchGraph(container, payloadId, url);
    return;
  }
  renderResearchGraph(container, payloadId, payload);
}

async function loadResearchGraph(container, payloadId, url) {
  setGraphStatus(payloadId, "正在加载文章关系图...");
  try {
    const payload = await apiClient.loadGraph(url);
    payloadCache.set(url, payload);
    renderResearchGraph(container, payloadId, payload);
    setGraphStatus(payloadId, payload.edges?.length ? "点击节点查看详情" : "暂无可展示的文章关联");
  } catch (error) {
    setGraphStatus(payloadId, "文章关系图加载失败");
    logger.warn("研究图谱加载失败", error);
  }
}

function initResearchGraphCandidates(container, options = {}) {
  const url = container.dataset.researchGraphCandidates || "";
  const shouldForceRefresh = options.noCache !== false;
  if (!url || (!shouldForceRefresh && initialized.get(container) === url)) return;
  initialized.set(container, url);
  if (!shouldForceRefresh && candidateCache.has(url)) {
    renderResearchGraphCandidates(container, candidateCache.get(url));
    return;
  }
  loadResearchGraphCandidates(container, url, { ...options, noCache: shouldForceRefresh });
}

async function loadResearchGraphCandidates(container, url, options = {}) {
  try {
    const payload = await apiClient.loadCandidates(url, options);
    candidateCache.set(url, payload);
    renderResearchGraphCandidates(container, payload);
  } catch (error) {
    graphView.renderCandidateLoadError(container);
    logger.warn("候选知识关系加载失败", error);
  }
}

function renderResearchGraphCandidates(container, payload = {}) {
  graphView.renderCandidates(container, payload, {
    confirm: confirmKnowledgeCandidate,
    ignore: ignoreKnowledgeCandidate
  });
}

async function confirmKnowledgeCandidate(button, candidate) {
  return mutateKnowledgeCandidate(button, candidate, {
    url: "/api/research-graph/knowledge-candidates/confirm",
    pendingText: "确认中",
    errorPrefix: "确认失败"
  });
}

async function ignoreKnowledgeCandidate(button, candidate) {
  return mutateKnowledgeCandidate(button, candidate, {
    url: "/api/research-graph/knowledge-candidates/ignore",
    pendingText: "忽略中",
    errorPrefix: "忽略失败"
  });
}

async function mutateKnowledgeCandidate(button, candidate, options = {}) {
  if (!candidate?.from || !candidate?.to) return;
  const mutationView = graphView.setCandidateMutationPending(button, options.pendingText || "处理中");
  try {
    await apiClient.mutateCandidate(options.url, candidate);
    mutationView.remove();
    refreshRemoteResearchGraphs();
  } catch (error) {
    mutationView.restore();
    logger.warn("候选知识关系处理失败", error);
    graphView.renderMutationError(options.errorPrefix || "处理失败", error);
  }
}

function refreshRemoteResearchGraphs() {
  payloadCache.clear();
  candidateCache.clear();
  document.querySelectorAll?.("[data-research-graph-canvas][data-research-graph-url]")?.forEach((container) => {
    const payloadId = container.dataset.researchGraphCanvas || "";
    const url = container.dataset.researchGraphUrl || "";
    if (!payloadId || !url) return;
    initialized.delete(container);
    container.replaceChildren();
    loadResearchGraph(container, payloadId, url);
  });
  document.querySelectorAll?.("[data-research-graph-candidates]")?.forEach((container) => {
    const url = container.dataset.researchGraphCandidates || "";
    if (!url) return;
    initialized.delete(container);
    container.replaceChildren();
    const status = document.createElement("span");
    status.textContent = "正在更新候选知识关系...";
    container.appendChild(status);
    initResearchGraphCandidates(container, { noCache: true });
  });
}

function renderResearchGraph(container, payloadId, payload) {
  const cy = createResearchGraphCanvas({
    container,
    payload,
    onNodeTap: (data) => renderInspector(payloadId, data),
    onCanvasTap: () => renderInspector(payloadId, null)
  });
  if (!cy) {
    setGraphStatus(payloadId, "暂无可展示的文章关联");
    return;
  }
  initialized.set(container, payloadId);
  bindGraphControls({ payloadId, cy, cssEscape });
  container.__researchGraph = cy;
}

function renderInspector(payloadId, data) {
  const panel = document.querySelector(`[data-research-graph-inspector="${cssEscape(payloadId)}"]`);
  graphView.renderInspector(panel, data);
}

function setGraphStatus(payloadId, text) {
  const panel = document.querySelector(`[data-research-graph-inspector="${cssEscape(payloadId)}"]`);
  graphView.renderStatus(panel, text);
}

function openEntry(entryId) {
  const id = String(entryId || "").trim();
  if (!id) return;
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.entry = id;
  button.hidden = true;
  document.body.appendChild(button);
  button.click();
  button.remove();
}

function parsePayload(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function cssEscape(value) {
  if (globalThis.CSS?.escape) return globalThis.CSS.escape(value);
  return String(value || "").replace(/["\\]/g, "\\$&");
}

function observeResearchGraphs() {
  initResearchGraphs();
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes || []) {
        if (node.nodeType !== 1) continue;
        if (node.matches?.("[data-research-graph-canvas]")) initResearchGraph(node);
        else if (node.matches?.("[data-research-graph-candidates]")) initResearchGraphCandidates(node);
        else initResearchGraphs(node);
      }
    }
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", observeResearchGraphs, { once: true });
} else {
  observeResearchGraphs();
}

window.WikiResearchGraphRenderer = {
  initResearchGraph,
  initResearchGraphs,
  initResearchGraphCandidates
};
