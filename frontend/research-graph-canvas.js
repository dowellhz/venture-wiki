import cytoscape from "cytoscape";

const NODE_COLORS = {
  report: "#2563eb",
  topic: "#0f766e",
  company: "#7c3aed",
  technology: "#b45309",
  standard: "#475569",
  source: "#15803d",
  metric: "#0369a1",
  pending_reference: "#b91c1c"
};

const NODE_LABELS = {
  report: "报告",
  topic: "主题",
  company: "公司",
  technology: "技术",
  standard: "标准",
  source: "来源",
  metric: "指标",
  pending_reference: "待核验"
};

export function createResearchGraphCanvas({ container, payload, onNodeTap, onCanvasTap }) {
  const elements = buildElements(payload);
  if (!elements.length) return null;
  const cy = cytoscape({
    container,
    elements,
    minZoom: 0.45,
    maxZoom: 2.2,
    wheelSensitivity: 0.25,
    style: buildStyle(),
    layout: buildCoseLayout(false)
  });
  cy.on("tap", "node", (event) => onNodeTap?.(event.target.data()));
  cy.on("tap", (event) => {
    if (event.target === cy) onCanvasTap?.();
  });
  return cy;
}

export function bindGraphControls({ payloadId, cy, cssEscape }) {
  const fitButton = document.querySelector(`[data-research-graph-fit="${cssEscape(payloadId)}"]`);
  const layoutButton = document.querySelector(`[data-research-graph-layout="${cssEscape(payloadId)}"]`);
  const modeButtons = Array.from(document.querySelectorAll(`[data-research-graph-mode="${cssEscape(payloadId)}"]`));
  let currentMode = "strength";
  fitButton?.addEventListener("click", () => cy.fit(undefined, 32));
  layoutButton?.addEventListener("click", () => runGraphLayout(cy, currentMode, true));
  modeButtons.forEach((button) => {
    button.addEventListener("click", () => {
      currentMode = button.dataset.researchGraphModeValue || "strength";
      modeButtons.forEach((item) => item.classList.toggle("active", item === button));
      runGraphLayout(cy, currentMode, true);
    });
  });
}

function buildElements(payload = {}) {
  const nodes = Array.isArray(payload.nodes) ? payload.nodes : [];
  const edges = Array.isArray(payload.edges) ? payload.edges : [];
  const visibleNodeIds = new Set(nodes.map((node) => node?.id).filter(Boolean));
  const nodeElements = nodes.map((node) => ({
    group: "nodes",
    data: {
      id: node.id,
      label: truncateLabel(node.label || node.normalizedKey || node.id || ""),
      fullLabel: node.label || node.normalizedKey || node.id || "",
      type: node.type || "topic",
      typeLabel: NODE_LABELS[node.type] || node.type || "节点",
      color: NODE_COLORS[node.type] || "#64748b",
      entryId: node.entryId || "",
      sourceId: node.sourceId || "",
      normalizedKey: node.normalizedKey || "",
      url: node.data?.url || "",
      archiveFile: node.data?.archiveFile || "",
      relationWeight: Number(node.data?.relationWeight || 0),
      updatedAt: node.data?.updatedAt || "",
      categoryLevel1: node.data?.category?.level1 || "",
      categoryLevel2: node.data?.category?.level2 || "",
      weight: node.type === "report" && node.entryId === payload.entryId ? 46 : (node.data?.relationWeight ? 34 : 30)
    }
  }));
  const edgeElements = edges
    .filter((edge) => visibleNodeIds.has(edge.from) && visibleNodeIds.has(edge.to))
    .map((edge) => ({
      group: "edges",
      data: {
        id: edge.id,
        source: edge.from,
        target: edge.to,
        label: edge.data?.sharedCount ? `共享 ${edge.data.sharedCount}` : (edge.type || "")
      }
    }));
  return [...nodeElements, ...edgeElements];
}

function buildStyle() {
  return [
    {
      selector: "node",
      style: {
        "background-color": "data(color)",
        "border-color": "#ffffff",
        "border-width": 2,
        color: "#0f172a",
        content: "data(label)",
        "font-family": "ui-sans-serif, -apple-system, BlinkMacSystemFont, Segoe UI, PingFang SC, Microsoft YaHei, Noto Sans CJK SC, sans-serif",
        "font-size": 10,
        "font-weight": 600,
        height: "data(weight)",
        "min-zoomed-font-size": 7,
        "overlay-opacity": 0,
        "text-background-color": "#ffffff",
        "text-background-opacity": 0.88,
        "text-background-padding": 3,
        "text-margin-y": 8,
        "text-max-width": 88,
        "text-valign": "bottom",
        "text-wrap": "wrap",
        width: "data(weight)"
      }
    },
    {
      selector: "node[entryId != '']",
      style: {
        "border-color": "#bfdbfe",
        "border-width": 3,
        cursor: "pointer"
      }
    },
    {
      selector: "edge",
      style: {
        "curve-style": "bezier",
        "line-color": "#cbd5e1",
        opacity: 0.75,
        "target-arrow-color": "#cbd5e1",
        "target-arrow-shape": "triangle",
        width: 1.4
      }
    },
    {
      selector: "node:selected",
      style: {
        "border-color": "#0f172a",
        "border-width": 3
      }
    }
  ];
}

function runGraphLayout(cy, mode = "strength", animate = true) {
  if (mode === "time") {
    applyPresetPositions(cy, positionNodesByTime(cy));
  } else if (mode === "category") {
    applyPresetPositions(cy, positionNodesByCategory(cy));
  } else {
    cy.layout(buildCoseLayout(animate)).run();
  }
}

function buildCoseLayout(animate) {
  return {
    name: "cose",
    animate,
    animationDuration: animate ? 280 : 0,
    randomize: false,
    fit: true,
    padding: 32,
    nodeRepulsion: 6000,
    idealEdgeLength: 105,
    edgeElasticity: 80
  };
}

function applyPresetPositions(cy, positions) {
  cy.layout({
    name: "preset",
    animate: true,
    animationDuration: 260,
    fit: true,
    padding: 34,
    positions: (node) => positions.get(node.id()) || node.position()
  }).run();
}

function positionNodesByTime(cy) {
  const nodes = cy.nodes().sort((a, b) => timestampMs(b.data("updatedAt")) - timestampMs(a.data("updatedAt")) || String(a.data("fullLabel")).localeCompare(String(b.data("fullLabel")), "zh-Hans-CN"));
  const positions = new Map();
  const columns = Math.max(1, Math.ceil(Math.sqrt(nodes.length)));
  nodes.forEach((node, index) => {
    positions.set(node.id(), {
      x: (index % columns) * 150,
      y: Math.floor(index / columns) * 92
    });
  });
  return positions;
}

function positionNodesByCategory(cy) {
  const groups = new Map();
  cy.nodes().forEach((node) => {
    const key = node.data("categoryLevel1") || node.data("typeLabel") || "未分类";
    const list = groups.get(key) || [];
    list.push(node);
    groups.set(key, list);
  });
  const positions = new Map();
  const categoryNames = Array.from(groups.keys()).sort((a, b) => String(a).localeCompare(String(b), "zh-Hans-CN"));
  const columns = Math.max(1, Math.ceil(Math.sqrt(categoryNames.length)));
  categoryNames.forEach((name, groupIndex) => {
    const baseX = (groupIndex % columns) * 260;
    const baseY = Math.floor(groupIndex / columns) * 210;
    const nodes = groups.get(name).sort((a, b) => Number(b.data("relationWeight") || 0) - Number(a.data("relationWeight") || 0));
    const radius = Math.max(42, 22 + nodes.length * 7);
    nodes.forEach((node, index) => {
      const angle = nodes.length === 1 ? 0 : (Math.PI * 2 * index) / nodes.length;
      positions.set(node.id(), {
        x: baseX + Math.cos(angle) * radius,
        y: baseY + Math.sin(angle) * radius
      });
    });
  });
  return positions;
}

function timestampMs(value) {
  const ms = Date.parse(value || "");
  return Number.isFinite(ms) ? ms : 0;
}

function truncateLabel(label) {
  const value = String(label || "").trim();
  return value.length > 18 ? `${value.slice(0, 18)}...` : value;
}
